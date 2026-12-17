import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const componentUrl = new URL("../src/components/quote-pdf-actions.tsx", import.meta.url);
const clientUrl = new URL("../src/lib/quote-pdf-download-client.ts", import.meta.url);

function transpile(url) {
  assert.ok(existsSync(url), `debe existir ${url.pathname.split("/").at(-1)}`);
  return ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: {
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
}

function loadClient() {
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", transpile(clientUrl))(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

function loadComponent(client) {
  const compiledModule = { exports: {} };
  const componentRequire = (id) => id === "@/lib/quote-pdf-download-client" ? client : require(id);
  Function("require", "module", "exports", transpile(componentUrl))(componentRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

test("separa la vista previa de escritorio de la descarga del presupuesto", () => {
  const client = loadClient();
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { QuotePdfActions } = loadComponent(client);
  const markup = renderToStaticMarkup(
    React.createElement(QuotePdfActions, { identifier: "P 01/08", className: "accion" }),
  );

  assert.match(markup, /href="\/api\/pdfs\/quotes\/P%2001%2F08"/);
  assert.match(markup, /target="_blank"/);
  assert.match(markup, />Ver PDF<\/a>/);
  assert.match(markup, /<button[^>]*>Descargar PDF<\/button>/);
  assert.doesNotMatch(markup, /href="[^"]+\?download=1"/);
});

test("descarga el PDF autenticado como blob en lugar de navegar la PWA", async () => {
  const { downloadQuotePdf } = loadClient();
  const calls = [];
  const anchor = {
    click() { calls.push("click"); },
    download: "",
    href: "",
    remove() { calls.push("remove"); },
  };
  const browser = {
    createAnchor() { return anchor; },
    createObjectUrl(blob) { calls.push(["blob", blob.type]); return "blob:presupuesto"; },
    fetch: async (url, init) => {
      calls.push(["fetch", url, init]);
      return new Response(new Blob(["pdf"], { type: "application/pdf" }), {
        headers: { "content-disposition": 'attachment; filename="presupuesto_P-0108.pdf"' },
      });
    },
    mountAnchor() { calls.push("mount"); },
    revokeObjectUrl(url) { calls.push(["revoke", url]); },
    schedule(callback) { callback(); },
  };

  await downloadQuotePdf("P 01/08", browser);

  assert.deepEqual(calls[0], ["fetch", "/api/pdfs/quotes/P%2001%2F08?download=1", {
    cache: "no-store",
    credentials: "same-origin",
  }]);
  assert.equal(anchor.href, "blob:presupuesto");
  assert.equal(anchor.download, "presupuesto_P-0108.pdf");
  assert.deepEqual(calls.slice(2), ["mount", "click", "remove", ["revoke", "blob:presupuesto"]]);
});

test("informa el error real si el servidor no puede generar el PDF", async () => {
  const { downloadQuotePdf } = loadClient();
  const browser = {
    fetch: async () => new Response(JSON.stringify({ error: "Presupuesto no encontrado" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    }),
  };

  await assert.rejects(() => downloadQuotePdf("P-9999", browser), /Presupuesto no encontrado/);
});
