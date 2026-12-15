import assert from "node:assert/strict";
import test from "node:test";
import { groupOccasionalExpenses } from "../src/lib/occasional-expense-groups.ts";

test("gastos ocasionales con el mismo concepto se agrupan sin perder sus movimientos", () => {
  const groups = groupOccasionalExpenses([
    { costId: "1", concept: " Comida ", detail: "Almuerzo lunes", date: "2026-12-14", gross: 32000, recognized: 32000, vatCredit: 0, settlement: "paid" },
    { costId: "2", concept: "COMÍDA", detail: "Almuerzo martes", date: "2026-12-15", gross: 32000, recognized: 32000, vatCredit: 0, settlement: "pending" },
    { costId: "3", concept: "Ferretería", detail: "Tornillos", date: "2026-12-15", gross: 10000, recognized: 8264.46, vatCredit: 1735.54, settlement: "paid" },
  ]);

  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0], {
    key: "comida",
    concept: "Comida",
    gross: 64000,
    recognized: 64000,
    vatCredit: 0,
    settlement: "mixed",
    entries: [
      { costId: "1", concept: " Comida ", detail: "Almuerzo lunes", date: "2026-12-14", gross: 32000, recognized: 32000, vatCredit: 0, settlement: "paid" },
      { costId: "2", concept: "COMÍDA", detail: "Almuerzo martes", date: "2026-12-15", gross: 32000, recognized: 32000, vatCredit: 0, settlement: "pending" },
    ],
  });
  assert.equal(groups[1].concept, "Ferretería");
});
