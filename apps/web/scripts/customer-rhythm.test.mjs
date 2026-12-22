import assert from "node:assert/strict";
import { test } from "node:test";
import { customerMetrics, classifyChurn, classifyCustomerActivity } from "../src/lib/customer-rhythm.ts";

const D = (iso) => Date.parse(`${iso}T00:00:00-03:00`);

test("Intercountry: 141 días de atraso y perdido, sin desplazar fechas de negocio", () => {
  const result = classifyCustomerActivity([
    "2026-01-30", "2026-02-24", "2026-03-12", "2026-04-16",
    "2026-05-07", "2026-06-04", "2026-07-06",
  ], "2026-12-22");
  assert.equal(result.state, "perdido");
  assert.equal(result.lastPurchase, "2026-07-06");
  assert.equal(result.averageDays, 28);
  assert.equal(result.daysSinceLastPurchase, 169);
  assert.equal(result.delayDays, 141);
});

test("clasificación comparte los límites de seguimiento y se actualiza al recomprar", () => {
  const dates = ["2026-09-02", "2026-09-22", "2026-10-12"];
  for (const [today, state] of [["2026-10-28", "al_dia"], ["2026-10-29", "contactar"],
    ["2026-11-06", "contactar"], ["2026-11-07", "riesgo"],
    ["2026-11-21", "riesgo"], ["2026-11-22", "perdido"]]) {
    assert.equal(classifyCustomerActivity(dates, today).state, state, today);
  }
  assert.equal(classifyCustomerActivity([...dates, "2026-11-22"], "2026-11-22").state, "al_dia");
});

test("no inventa ritmo con una sola fecha, deduplica, ordena y excluye fechas futuras", () => {
  assert.equal(classifyCustomerActivity([], "2026-12-22").state, "sin_historial");
  const one = classifyCustomerActivity(["2026-12-20", "2026-12-20", "2027-01-01", "invalid"], "2026-12-22");
  assert.equal(one.state, "sin_historial");
  assert.equal(one.purchases, 1);
  assert.equal(one.lastPurchase, "2026-12-20");
  assert.equal(one.daysSinceLastPurchase, 2);
  assert.equal(one.averageDays, null);
  assert.deepEqual(classifyCustomerActivity(["2026-10-12", "2026-09-02", "2026-09-22"], "2026-11-22"),
    classifyCustomerActivity(["2026-09-02", "2026-09-22", "2026-10-12"], "2026-11-22"));
});

test("customerMetrics: gaps regulares y caso sin gaps", () => {
  // 3 compras separadas 30 días -> promedio 30
  const ts = [D("2025-11-26"), D("2025-12-26"), D("2026-01-25")];
  assert.equal(customerMetrics(ts).average, 30);
  assert.equal(customerMetrics(ts).intervals, 2);
  // 1 compra -> sin gaps
  assert.deepEqual(customerMetrics([D("2026-01-01")]), { average: 1, deviation: 0, intervals: 0 });
});

test("classifyChurn: alta = primera compra dentro del período", () => {
  const start = D("2026-03-01");
  const next = D("2026-04-01");
  assert.equal(classifyChurn([D("2026-03-10")], start, next).alta, true);
  assert.equal(classifyChurn([D("2026-02-10")], start, next).alta, false);
});

test("classifyChurn: baja = última + 2×promedio cae en el período; requiere >=2 compras", () => {
  const start = D("2026-03-01");
  const next = D("2026-04-01");
  // promedio 30, última 2026-01-25 -> baja = +60d = 2026-03-26 (dentro)
  const ts = [D("2025-11-26"), D("2025-12-26"), D("2026-01-25")];
  const r = classifyChurn(ts, start, next);
  assert.equal(r.baja, true);
  assert.equal(r.alta, false);
  // 1 sola compra -> nunca baja
  assert.equal(classifyChurn([D("2026-01-01")], start, next).baja, false);
  // recompra que mueve la última fuera del umbral del período -> no baja
  const reactivado = [...ts, D("2026-05-01")];
  assert.equal(classifyChurn(reactivado, start, next).baja, false);
});
