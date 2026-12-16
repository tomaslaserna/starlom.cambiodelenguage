import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const compiled = { exports: {} };
const source = readFileSync(new URL("../src/lib/administration-report-domain.ts", import.meta.url), "utf8");
Function("module", "exports", ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(compiled, compiled.exports);
const { reportRange, reportMonthKeys, weeklySalesProgression } = compiled.exports;

test("a complete calendar month is archivable while a partial range is not", () => {
  assert.deepEqual(reportRange("2026-12-01", "2026-12-31", "2026-12-16"), {
    from: "2026-12-01", to: "2026-12-31", endExclusive: "2027-01-01", monthlyKey: "2026-12", partialFuture: true,
  });
  assert.equal(reportRange("2026-12-01", "2026-12-15", "2026-12-16").monthlyKey, null);
});

test("ranges are ordered, capped and enumerate every touched month", () => {
  assert.throws(() => reportRange("2026-12-31", "2026-12-01", "2026-12-16"), /posterior/i);
  assert.throws(() => reportRange("2025-01-01", "2026-12-31", "2026-12-16"), /366/);
  assert.deepEqual(reportMonthKeys("2026-11-20", "2027-01-04"), ["2026-11", "2026-12", "2027-01"]);
});

test("weekly progression is deterministic and keeps zero weeks", () => {
  assert.deepEqual(weeklySalesProgression("2026-12-01", "2026-12-20", [
    { date: "2026-12-01", total: 100 }, { date: "2026-12-07", total: 200 }, { date: "2026-12-20", total: 50 },
  ]), [
    { from: "2026-12-01", to: "2026-12-07", total: 300 },
    { from: "2026-12-08", to: "2026-12-14", total: 0 },
    { from: "2026-12-15", to: "2026-12-20", total: 50 },
  ]);
});
