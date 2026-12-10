import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("live race shows target, lanes, ranking, reconciliation and per-seller chart", async () => {
  const live = await readFile(new URL("../src/app/sales-engine/vendors/sales-race-live.tsx", import.meta.url), "utf8");
  const chart = await readFile(new URL("../src/app/sales-engine/vendors/sales-race-chart.tsx", import.meta.url), "utf8");
  for (const label of ["Meta mensual", "Ranking en vivo", "Sin asignar", "Conciliación", "Pantalla completa"]) {
    assert.match(live, new RegExp(label));
  }
  assert.match(live, /snapshot\.participants\.map/);
  assert.match(live, /canEditGoal/);
  assert.match(chart, /snapshot\.participants/);
  assert.match(chart, /<svg/);
  assert.match(chart, /aria-label/);
});

test("live race uses visibility-aware polling and preserves stale data", async () => {
  const live = await readFile(new URL("../src/app/sales-engine/vendors/sales-race-live.tsx", import.meta.url), "utf8");
  assert.match(live, /useVisibilityAwarePolling/);
  assert.match(live, /intervalMs:\s*15_000/);
  assert.match(live, /refreshOnFocus:\s*true/);
  assert.match(live, /refreshOnVisible:\s*true/);
  assert.match(live, /demorado/);
  assert.match(live, /setSnapshot/);
});

test("race explains the monthly target with actionable and auditable indicators", async () => {
  const live = await readFile(new URL("../src/app/sales-engine/vendors/sales-race-live.tsx", import.meta.url), "utf8");
  for (const label of ["Falta para la meta", "Días restantes", "Ritmo diario requerido", "ventas sin asignar", "Aportes de vendedores"]) {
    assert.match(live, new RegExp(label));
  }
});
