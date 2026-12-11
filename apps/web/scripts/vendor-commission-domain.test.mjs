import assert from "node:assert/strict";
import test from "node:test";
import { calculateCommissionAmounts, classifyCommissionSales, classifyCommissionSalesWithPolicy } from "../src/lib/vendor-commission-domain.ts";

const policy = {
  recoveryDays: 90,
  newFirstRate: 10,
  newSecondRate: 50,
  newRecurringRate: 10,
  recoveredFirstRate: 10,
  recoveredSecondRate: 30,
  recoveredRecurringRate: 10,
};

const sale = (saleId, deliveredAt, extra = {}) => ({
  saleId,
  clientId: "client-1",
  sellerId: "seller-1",
  deliveredAt,
  saleNumber: saleId,
  netCurrent: 100,
  grossCurrent: 121,
  ...extra,
});

test("a new customer receives 10, 50 and then the recurring 10 percent rate", () => {
  const rows = classifyCommissionSales([
    sale("P-1", "2026-01-01T10:00:00-03:00"),
    sale("P-2", "2026-01-15T10:00:00-03:00"),
    sale("P-3", "2026-02-01T10:00:00-03:00"),
  ], policy);

  assert.deepEqual(rows.map(({ cycleType, cyclePurchaseNumber, rate }) => ({ cycleType, cyclePurchaseNumber, rate })), [
    { cycleType: "nuevo", cyclePurchaseNumber: 1, rate: 10 },
    { cycleType: "nuevo", cyclePurchaseNumber: 2, rate: 50 },
    { cycleType: "continuidad", cyclePurchaseNumber: 3, rate: 10 },
  ]);
});

test("a recovered customer receives 10, 30 and then 10 percent after more than 90 complete days", () => {
  const rows = classifyCommissionSales([
    sale("old", "2026-01-01T10:00:00-03:00"),
    sale("return", "2026-04-02T10:00:00-03:00"),
    sale("second", "2026-04-10T10:00:00-03:00"),
    sale("third", "2026-04-20T10:00:00-03:00"),
  ], policy);

  assert.deepEqual(rows.slice(1).map(({ cycleType, cyclePurchaseNumber, rate }) => ({ cycleType, cyclePurchaseNumber, rate })), [
    { cycleType: "recuperado", cyclePurchaseNumber: 1, rate: 10 },
    { cycleType: "recuperado", cyclePurchaseNumber: 2, rate: 30 },
    { cycleType: "continuidad", cyclePurchaseNumber: 3, rate: 10 },
  ]);
});

test("exactly 90 days is continuity and a zero-net sale does not consume sequence position", () => {
  const rows = classifyCommissionSales([
    sale("first", "2026-01-01T10:00:00-03:00"),
    sale("returned", "2026-01-20T10:00:00-03:00", { netCurrent: 0, grossCurrent: 0 }),
    sale("day-90", "2026-04-01T10:00:00-03:00"),
  ], policy);

  assert.deepEqual(rows.map((row) => row.saleId), ["first", "day-90"]);
  assert.equal(rows[1].cycleType, "nuevo");
  assert.equal(rows[1].cyclePurchaseNumber, 2);
  assert.equal(rows[1].rate, 50);
});

test("same timestamp orders by commercial number and UUID as a deterministic tiebreaker", () => {
  const deliveredAt = "2026-01-01T10:00:00-03:00";
  const rows = classifyCommissionSales([
    sale("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", deliveredAt, { saleNumber: "P-10" }),
    sale("cccccccc-cccc-cccc-cccc-cccccccccccc", deliveredAt, { saleNumber: "P-2" }),
    sale("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", deliveredAt, { saleNumber: "P-2" }),
  ], policy);

  assert.deepEqual(rows.map((row) => row.saleId), [
    "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    "cccccccc-cccc-cccc-cccc-cccccccccccc",
    "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  ]);
});

test("partial collection releases the same proportion of the commission over profit", () => {
  assert.deepEqual(calculateCommissionAmounts({ profitCurrent: 300, grossCurrent: 1210, grossCollected: 363, rate: 10 }), {
    total: 30,
    available: 9,
    pending: 21,
    collectedRatio: 0.3,
  });
});

test("commission money is rounded to cents and availability is capped between zero and total", () => {
  assert.deepEqual(calculateCommissionAmounts({ profitCurrent: 333.33, grossCurrent: 403.33, grossCollected: 999, rate: 10 }), {
    total: 33.33,
    available: 33.33,
    pending: 0,
    collectedRatio: 1,
  });
  assert.deepEqual(calculateCommissionAmounts({ profitCurrent: 333.33, grossCurrent: 403.33, grossCollected: -5, rate: 10 }), {
    total: 33.33,
    available: 0,
    pending: 33.33,
    collectedRatio: 0,
  });
});

test("a sale without profit never creates a negative commission", () => {
  assert.deepEqual(calculateCommissionAmounts({ profitCurrent: -70.38, grossCurrent: 56380, grossCollected: 56380, rate: 10 }), {
    total: 0,
    available: 0,
    pending: 0,
    collectedRatio: 1,
  });
});

test("versioned policies apply according to each sale delivery date", () => {
  const older = { ...policy, newFirstRate: 10, newSecondRate: 50 };
  const newer = { ...policy, newFirstRate: 12, newSecondRate: 35 };
  const rows = classifyCommissionSalesWithPolicy([
    sale("a", "2026-12-10T10:00:00Z"),
    sale("b", "2027-01-10T10:00:00Z"),
  ], (item) => Date.parse(item.deliveredAt) >= Date.parse("2027-01-01T00:00:00Z") ? newer : older);
  assert.deepEqual(rows.map((row) => row.rate), [10, 35]);
});

test("an existing customer starts a recovered cycle while a customer without history starts new", () => {
  const recovered = classifyCommissionSales([
    sale("return", "2026-12-10T10:00:00Z", { initialCycleType: "recuperado" }),
    sale("second", "2026-12-20T10:00:00Z", { initialCycleType: "recuperado" }),
  ], policy);
  assert.deepEqual(recovered.map(({ cycleType, rate }) => ({ cycleType, rate })), [
    { cycleType: "recuperado", rate: 10 },
    { cycleType: "recuperado", rate: 30 },
  ]);
  assert.equal(classifyCommissionSales([sale("first", "2026-12-10T10:00:00Z")], policy)[0].cycleType, "nuevo");
});

test("commission cycles are independent when commercial ownership changes", () => {
  const rows = classifyCommissionSales([
    sale("m1", "2026-12-01T10:00:00Z", { sellerId: "matias" }),
    sale("f1", "2026-12-02T10:00:00Z", { sellerId: "francisco", initialCycleType: "recuperado" }),
  ], policy);
  assert.deepEqual(rows.map(({ sellerId, cyclePurchaseNumber }) => ({ sellerId, cyclePurchaseNumber })), [
    { sellerId: "matias", cyclePurchaseNumber: 1 },
    { sellerId: "francisco", cyclePurchaseNumber: 1 },
  ]);
});

test("returning to the same seller starts a distinct ownership cycle", () => {
  const rows = classifyCommissionSales([
    sale("m-old", "2026-12-01T10:00:00Z", { sellerId: "matias", ownershipCycleStartedAt: "2026-12-01T00:00:00Z" }),
    sale("m-return", "2027-03-01T10:00:00Z", {
      sellerId: "matias", ownershipCycleStartedAt: "2027-03-01T00:00:00Z", initialCycleType: "recuperado",
    }),
  ], policy);
  assert.deepEqual(rows.map(({ cycleType, cyclePurchaseNumber, rate }) => ({ cycleType, cyclePurchaseNumber, rate })), [
    { cycleType: "nuevo", cyclePurchaseNumber: 1, rate: 10 },
    { cycleType: "recuperado", cyclePurchaseNumber: 1, rate: 10 },
  ]);
});
