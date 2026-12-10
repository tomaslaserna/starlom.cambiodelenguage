import assert from "node:assert/strict";
import test from "node:test";
import { buildSalesRaceSnapshot } from "../src/lib/sales-race-domain.ts";

const participants = [
  { id: "augusto", name: "Augusto Finocchietti", color: "#1769E0", displayOrder: 1 },
  { id: "lucas", name: "Lucas La Serna", color: "#F59E0B", displayOrder: 2 },
  { id: "matias", name: "Matias Ferrer", color: "#10B981", displayOrder: 3 },
  { id: "fran", name: "Francisco Valdes", color: "#8B5CF6", displayOrder: 4 },
];

test("builds ranking, unassigned reconciliation and cumulative daily lines", () => {
  const snapshot = buildSalesRaceSnapshot({
    period: "2026-12-01",
    generatedAt: "2026-12-03T12:00:00-03:00",
    goal: 30_000_000,
    participants,
    dailyRows: [
      { date: "2026-12-01", sellerId: "lucas", amount: 1_000_000, salesCount: 1, lastSaleAt: "2026-12-01T15:00:00Z" },
      { date: "2026-12-02", sellerId: "fran", amount: 1_200_000, salesCount: 2, lastSaleAt: "2026-12-02T15:00:00Z" },
      { date: "2026-12-02", sellerId: null, amount: 300_000, salesCount: 1, lastSaleAt: "2026-12-02T16:00:00Z" },
      { date: "2026-12-03", sellerId: "lucas", amount: 500_000, salesCount: 1, lastSaleAt: "2026-12-03T15:00:00Z" },
    ],
  });

  assert.equal(snapshot.teamTotal, 3_000_000);
  assert.equal(snapshot.assignedTotal, 2_700_000);
  assert.equal(snapshot.unassignedTotal, 300_000);
  assert.equal(snapshot.reconciliationDifference, 0);
  assert.deepEqual(snapshot.participants.map((item) => item.id), ["lucas", "fran", "augusto", "matias"]);
  assert.equal(snapshot.participants[0].amount, 1_500_000);
  assert.equal(snapshot.participants[1].salesCount, 2);
  assert.equal(snapshot.progressPercent, 10);
  assert.deepEqual(snapshot.participants[0].series.map((point) => point.amount), [1_000_000, 1_000_000, 1_500_000]);
});

test("ties use sales count then name and zero goal remains finite", () => {
  const snapshot = buildSalesRaceSnapshot({
    period: "2026-12-01",
    goal: 0,
    participants,
    dailyRows: [
      { date: "2026-12-01", sellerId: "augusto", amount: 100, salesCount: 1, lastSaleAt: null },
      { date: "2026-12-01", sellerId: "lucas", amount: 100, salesCount: 2, lastSaleAt: null },
    ],
  });
  assert.deepEqual(snapshot.participants.slice(0, 2).map((item) => item.id), ["lucas", "augusto"]);
  assert.equal(snapshot.progressPercent, 0);
  assert.ok(Number.isFinite(snapshot.progressPercent));
});

test("calendar series includes every day from month start through the generated day", () => {
  const snapshot = buildSalesRaceSnapshot({
    period: "2026-12-01",
    generatedAt: "2026-12-30T12:00:00-03:00",
    goal: 1000,
    participants,
    dailyRows: [
      { date: "2026-12-01", sellerId: "fran", amount: 100, salesCount: 1, lastSaleAt: null },
      { date: "2026-12-29", sellerId: "fran", amount: 200, salesCount: 1, lastSaleAt: null },
    ],
  });
  const fran = snapshot.participants.find((item) => item.id === "fran");
  assert.equal(fran?.series.length, 30);
  assert.equal(fran?.series[27].amount, 100);
  assert.equal(fran?.series[28].amount, 300);
  assert.equal(fran?.series[29].amount, 300);
});
