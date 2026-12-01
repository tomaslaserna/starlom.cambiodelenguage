import assert from "node:assert/strict";
import test from "node:test";

import { quoteOpportunityMetrics } from "../src/lib/quote-opportunity-metrics.ts";

test("cuenta y suma solamente presupuestos no vencidos", () => {
  assert.deepEqual(
    quoteOpportunityMetrics([
      { valid: true, total: 100 },
      { valid: undefined, total: 50.25 },
      { valid: false, total: 900 },
    ]),
    { activeCount: 2, activeTotal: 150.25 },
  );
});

test("devuelve oportunidades en cero cuando todos están vencidos", () => {
  assert.deepEqual(
    quoteOpportunityMetrics([
      { valid: false, total: 100 },
      { valid: false, total: 50.25 },
    ]),
    { activeCount: 0, activeTotal: 0 },
  );
});
