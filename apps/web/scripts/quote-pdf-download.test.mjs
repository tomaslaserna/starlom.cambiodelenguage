import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const componentUrl = new URL("../src/components/quote-pdf-download-link.tsx", import.meta.url);

function loadComponent() {
  assert.ok(existsSync(componentUrl), "debe existir el enlace de descarga móvil de presupuestos");
  const source = readFileSync(componentUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

test("el PDF del presupuesto se descarga en la misma sesión móvil", () => {
  const { renderToStaticMarkup } = require("react-dom/server");
  const { QuotePdfDownloadLink } = loadComponent();
  const markup = renderToStaticMarkup(
    QuotePdfDownloadLink({ identifier: "P 01/08", children: "Descargar PDF" }),
  );

  assert.match(markup, /href="\/api\/pdfs\/quotes\/P%2001%2F08\?download=1"/);
  assert.match(markup, /download=""/);
  assert.doesNotMatch(markup, /target=/);
});
