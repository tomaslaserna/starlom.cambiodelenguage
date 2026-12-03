import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadPeriod() {
  const source = readFileSync(new URL("../src/app/calendar/calendar-period.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

test("month period always contains six complete weeks", () => {
  const { calendarPeriod } = loadPeriod();
  const period = calendarPeriod("month", "2027-02-10");
  assert.equal(period.dates.length, 42);
  assert.equal(period.dates[0], "2027-02-01");
  assert.equal(period.dates.at(-1), "2027-03-14");
});

test("week period starts Monday and anchor shifts by view", () => {
  const { calendarPeriod, shiftCalendarAnchor } = loadPeriod();
  assert.deepEqual(calendarPeriod("week", "2026-12-03").dates, [
    "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
  ]);
  assert.equal(shiftCalendarAnchor("week", "2026-12-03", 1), "2026-12-10");
  assert.equal(shiftCalendarAnchor("month", "2026-12-03", -1), "2026-11-03");
});

