import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadTypeScriptModule(relativePath) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const domain = loadTypeScriptModule("../src/lib/prospect-base-domain.ts");

test("normalizeProspectPhone unifica formatos argentinos con 0, 15, 54 y 549", () => {
  assert.equal(domain.normalizeProspectPhone("0351 15-382-3951"), "5493513823951");
  assert.equal(domain.normalizeProspectPhone("+54 9 351 382 3951"), "5493513823951");
  assert.equal(domain.normalizeProspectPhone("3513823951"), "5493513823951");
  assert.equal(domain.normalizeProspectPhone("No publicado"), "");
});

test("normalizeProspectText ignora acentos, puntuación y mayúsculas", () => {
  assert.equal(domain.normalizeProspectText("  Carnicería El Ñandú! "), "carniceria el nandu");
});

test("buildProspectSourceKey es estable para una misma fuente y referencia", () => {
  assert.equal(
    domain.buildProspectSourceKey("excel", "Restaurantes:9"),
    domain.buildProspectSourceKey("excel", "Restaurantes:9"),
  );
  assert.notEqual(
    domain.buildProspectSourceKey("excel", "Restaurantes:9"),
    domain.buildProspectSourceKey("excel", "Restaurantes:10"),
  );
});

test("mergeProspectCandidates fusiona por teléfono o correo y conserva todas las fuentes", () => {
  const merged = domain.mergeProspectCandidates([
    { sourceKey: "lead:a", sourceType: "lead", name: "Bar Central", phone: "0351 15-555-0101", email: "", address: "", locality: "Córdoba" },
    { sourceKey: "quote:b", sourceType: "quote", name: "BAR CENTRAL", phone: "+54 9 351 555 0101", email: "ventas@bar.com", address: "", locality: "Cordoba" },
    { sourceKey: "excel:c", sourceType: "external", name: "Otro", phone: "", email: "ventas@bar.com", address: "", locality: "Córdoba" },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].sourceKeys.sort(), ["excel:c", "lead:a", "quote:b"]);
  assert.equal(merged[0].phone, "5493515550101");
  assert.equal(merged[0].email, "ventas@bar.com");
});

test("mergeProspectCandidates no mezcla sucursales homónimas con direcciones distintas", () => {
  const merged = domain.mergeProspectCandidates([
    { sourceKey: "excel:a", sourceType: "external", name: "Pizzería Popular", phone: "", email: "", address: "Colón 10", locality: "Córdoba" },
    { sourceKey: "excel:b", sourceType: "external", name: "Pizzeria Popular", phone: "", email: "", address: "Rafael Núñez 20", locality: "Córdoba" },
  ]);
  assert.equal(merged.length, 2);
});

test("isInactiveProspect aplica más de 90 días y nunca compró", () => {
  const today = "2026-12-02";
  assert.equal(domain.isInactiveProspect(null, today), true);
  assert.equal(domain.isInactiveProspect("2026-09-03", today), false, "90 días exactos no entra");
  assert.equal(domain.isInactiveProspect("2026-09-02", today), true, "91 días sí entra");
});
