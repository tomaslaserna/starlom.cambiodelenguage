import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateCollectionScore,
  calculateComponentTarget,
  calculatePortfolioDevelopment,
  classifyReactivationGap,
  combineVendorScore,
} from "../src/lib/vendor-score-domain.ts";

test("reactivation boundaries separate score-only from the existing greater-than-90 commission rule", () => {
  assert.deepEqual([59, 60, 89, 90, 91].map(classifyReactivationGap), [
    { units: 0, kind: "none", commissionEligible: false },
    { units: 0.5, kind: "score_only", commissionEligible: false },
    { units: 0.5, kind: "score_only", commissionEligible: false },
    { units: 1, kind: "recovered", commissionEligible: false },
    { units: 1, kind: "recovered", commissionEligible: true },
  ]);
});

test("component target uses ceiling P75 with a floor of two", () => {
  assert.equal(calculateComponentTarget([0, 1, 2, 4, 6, 8]), 6);
  assert.equal(calculateComponentTarget([0, 1, 1]), 2);
});

test("two measurable components produce a provisional score with renormalized weights", () => {
  const result = combineVendorScore({ acquisition: 80, reactivation: null, development: 40, collections: null });
  assert.equal(result.status, "provisional");
  assert.equal(result.score, 58);
  assert.deepEqual(result.availableComponents, ["acquisition", "development"]);
});

test("fewer than two measurable components never display a misleading zero", () => {
  assert.deepEqual(combineVendorScore({ acquisition: null, reactivation: null, development: 75, collections: null }), {
    score: null,
    status: "insufficient",
    availableComponents: ["development"],
  });
});

test("portfolio development is real with sufficient comparable coverage", () => {
  const result = calculatePortfolioDevelopment({ comparableCoverage: 0.8, clients: [
    { baseline: 100, current: 120 }, { baseline: 100, current: 80 }, { baseline: 300, current: 330 },
  ] });
  assert.equal(result.measurable, true);
  assert.equal(result.estimated, false);
  assert.equal(result.score, 53.33);
});

test("nominal development below 70 percent coverage is estimated and capped", () => {
  const high = calculatePortfolioDevelopment({ comparableCoverage: 0.5, clients: [
    { baseline: 100, current: 500 }, { baseline: 100, current: 500 }, { baseline: 100, current: 500 },
  ] });
  assert.equal(high.score, 75);
  assert.equal(high.estimated, true);
  const mixed = calculatePortfolioDevelopment({ comparableCoverage: 0.5, clients: [
    { baseline: 100, current: 300 }, { baseline: 100, current: 300 }, { baseline: 100, current: 0 },
  ] });
  assert.equal(mixed.score, 58.33);
});

test("collections use amount-weighted delay and require three due documents across two clients", () => {
  const result = calculateCollectionScore([
    { clientId: "a", amount: 100, delayDays: 0 }, { clientId: "a", amount: 100, delayDays: 15 },
    { clientId: "b", amount: 200, delayDays: 30 },
  ]);
  assert.deepEqual(result, { measurable: true, score: 37.5, evidenceCount: 3 });
  assert.equal(calculateCollectionScore([{ clientId: "a", amount: 100, delayDays: 0 }]).measurable, false);
});
