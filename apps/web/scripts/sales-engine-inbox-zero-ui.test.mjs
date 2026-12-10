import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const daily = readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/app/sales-engine/page.tsx", import.meta.url), "utf8");

test("los cuatro indicadores son botones que abren bandejas derivadas de las mismas misiones", () => {
  for (const label of ["Prioridad inmediata", "Recontactos sugeridos", "Presupuestos accionables", "Cartera en observación"]) {
    assert.match(daily, new RegExp(label, "i"));
  }
  assert.match(daily, /missionsForInbox/);
  assert.match(daily, /setActiveInbox/);
  assert.match(daily, /aria-pressed/);
  assert.match(daily, /Abrir bandeja/i);
  assert.doesNotMatch(page, /<StatCard/);
});

test("la bandeja explica el origen y conserva el cierre trazable de cada misión", () => {
  assert.match(daily, /Origen:/i);
  assert.match(daily, /Realizada/);
  assert.match(daily, /nextFollowupOn/);
  assert.match(daily, /completeSalesMissionAction/);
  assert.match(daily, /Al día/);
});

test("elegir una pestaña sale del filtro cruzado para evitar combinaciones confusas", () => {
  assert.match(daily, /setActiveInbox\(null\)[\s\S]*setActiveLane/);
  assert.match(daily, /aria-selected={!activeInbox && activeLane === item\.lane}/);
  assert.match(page, /monthSalesTotal=/);
});
