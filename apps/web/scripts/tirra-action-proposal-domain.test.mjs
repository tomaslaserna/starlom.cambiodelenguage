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
  const moduleRequire = (id) => id === "@/lib/leads-domain"
    ? { LEAD_BUSINESS_SEGMENTS: ["Restaurante", "Carnicería", "Cafetería", "Bar", "Salón de eventos", "Cancha o club deportivo", "Consorcio", "Fábrica o industria", "Salud o rehabilitación", "Hotelería", "Comercio", "Empresa de limpieza", "Institución", "Otro"] }
    : require(id);
  Function("require", "module", "exports", compiled)(moduleRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const domain = loadTypeScriptModule("../src/lib/supervisor-lab/action-proposal-domain.ts");

test("calendar reminder accepts the bounded immutable action payload", () => {
  assert.deepEqual(domain.parseTirraActionPayload("calendar_reminder", {
    title: "Llamar a Pinar",
    description: "Confirmar stock",
    deadline: "2026-12-04T13:00:00.000Z",
    assignedTo: "Augusto",
    recurrence: { type: "none" },
  }), {
    title: "Llamar a Pinar",
    description: "Confirmar stock",
    deadline: "2026-12-04T13:00:00.000Z",
    assignedTo: "Augusto",
    recurrence: { type: "none" },
  });
});

test("calendar reminder rejects malformed dates, oversized text and injected status", () => {
  assert.throws(() => domain.parseTirraActionPayload("calendar_reminder", { title: "Llamar", deadline: "mañana" }), /fecha/i);
  assert.throws(() => domain.parseTirraActionPayload("calendar_reminder", { title: "x".repeat(181), deadline: "2026-12-04T13:00:00.000Z" }), /180/);
  assert.throws(() => domain.parseTirraActionPayload("calendar_reminder", { title: "Llamar", deadline: "2026-12-04T13:00:00.000Z", status: "confirmed" }), /campo|reconocido/i);
});

test("prospect rejects a business segment outside the shared CRM catalog", () => {
  assert.throws(() => domain.parseTirraActionPayload("prospect_create", { name: "Prueba", businessSegment: "Rubro inventado" }), /rubro/i);
});

test("prospect requires a name and accepts only declared commercial fields", () => {
  assert.deepEqual(domain.parseTirraActionPayload("prospect_create", {
    name: "Espacio O2",
    phone: "3515550101",
    email: "ventas@o2.com",
    nextFollowup: "2026-12-10",
  }), {
    name: "Espacio O2",
    phone: "3515550101",
    email: "ventas@o2.com",
    nextFollowup: "2026-12-10",
    locality: "",
    source: "LA TIRRA",
    notes: "",
    businessSegment: "",
  });
  assert.throws(() => domain.parseTirraActionPayload("prospect_create", { phone: "3515550101" }), /nombre/i);
  assert.throws(() => domain.parseTirraActionPayload("prospect_create", { name: "O2", result: { id: "forged" } }), /campo|reconocido/i);
});

test("unknown action types and confirmation decisions are rejected", () => {
  assert.throws(() => domain.parseTirraActionPayload("payment_create", {}), /acción/i);
  assert.deepEqual(domain.parseTirraConfirmation({ decision: "confirm" }), { decision: "confirm" });
  assert.deepEqual(domain.parseTirraConfirmation({ decision: "confirm_duplicate" }), { decision: "confirm_duplicate" });
  assert.throws(() => domain.parseTirraConfirmation({ decision: "auto", payload: {} }), /confirmación/i);
});

