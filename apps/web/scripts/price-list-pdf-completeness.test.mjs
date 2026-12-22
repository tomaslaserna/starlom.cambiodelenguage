import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, aliases = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const m = { exports: {} };
  Function("require", "module", "exports", compiled)(name => aliases[name] ?? require(name), m, m.exports);
  return m.exports;
}
const format = load("../src/lib/format.ts");
const { createPdfFile } = load("../src/lib/pdf/renderer.ts", { "../format": format });

// These fixtures use PDFKit's standard Helvetica/WinAnsi font and ASCII identifiers.
// Read the actual emitted text streams, not calls to the renderer: clipped lines never reach them.
function emittedText(buffer) {
  const parts = [];
  for (const match of buffer.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let stream;
    try { stream = inflateSync(Buffer.from(match[1], "latin1")).toString("latin1"); }
    catch { continue; }
    for (const block of stream.matchAll(/BT\b([\s\S]*?)\bET/g)) {
      parts.push([...block[1].matchAll(/<([0-9a-f]+)>/gi)].map(m => Buffer.from(m[1], "hex").toString("latin1")).join(""));
    }
  }
  return parts.join("\n");
}

for (const sizes of [[6, 21, 1, 2, 3], [1], [33], [120, 6]]) {
  test(`price-list PDF retains every product and matching amount across groups ${sizes}`, async () => {
    const expected = [];
    let index = 0;
    const file = await createPdfFile("completeness.pdf", ({ pdf }) => {
      pdf.drawHeader({ title: "Lista de precios", code: "LP", number: "MINORISTA", date: "22/12/2026" });
      for (const [group, size] of sizes.entries()) {
        pdf.section(`Grupo ${group}`);
        const rows = Array.from({ length: size }, () => {
          const id = String(++index).padStart(3, "0");
          expected.push([`PRODUCT_${id}`, `AMOUNT_${id}`]);
          return [`CODE_${id}`, `PRODUCT_${id}`, `PACK_${id}`, `AMOUNT_${id}`];
        });
        pdf.catalogTable([{ label: "Codigo", width: 74 }, { label: "Producto", width: 208 },
          { label: "Presentacion", width: 96 }, { label: "Precio", width: 126, align: "right" }], rows,
          { density: sizes.length === 1 && sizes[0] === 33 ? "compact" : "standard" });
      }
    });
    const text = emittedText(file.buffer);
    for (const [product, amount] of expected) {
      assert.ok(text.includes(product), `${product} missing from the actual PDF`);
      assert.ok(text.includes(amount), `${amount} missing from the actual PDF`);
    }
    assert.equal((text.match(/PRODUCT_\d{3}/g) ?? []).length, expected.length);
    if (process.argv.includes("--write-fixtures")) {
      const directory = new URL("../.next/price-list-fixtures/", import.meta.url);
      mkdirSync(directory, { recursive: true });
      writeFileSync(new URL(`${sizes.join("-")}.pdf`, directory), file.buffer);
    }
  });
}
