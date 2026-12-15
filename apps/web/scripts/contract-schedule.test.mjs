import assert from "node:assert/strict";
import test from "node:test";
import { buildContractSchedule } from "../src/lib/contract-schedule.ts";

const terms = {
  amountCents: 12000, principalCents: 9000, interestCents: 3000, currency: "ARS",
};
const schedule = {
  ...terms, firstDueDate: "2027-01-31", dueDay: 31, installmentCount: 6, nextUnpaidNumber: 1,
};

test("six installments clamp each month independently and return to the chosen day", () => {
  const items = buildContractSchedule(schedule);
  assert.deepEqual(items.map(item => item.dueDate), [
    "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30",
  ]);
  assert.deepEqual(items[1], { number: 2, period: "2027-02", dueDate: "2027-02-28", ...terms });
});

test("the explicit first date takes precedence and leap years do not shift March", () => {
  for (const day of [29, 30, 31]) {
    const items = buildContractSchedule({
      ...schedule, firstDueDate: "2027-12-20", dueDay: day, installmentCount: 4,
    });
    assert.deepEqual(items.map(item => item.dueDate), [
      "2027-12-20", "2028-01-" + day, "2028-02-29", "2028-03-" + day,
    ]);
  }
});

test("the declared unpaid start omits history and an end date includes the last due day", () => {
  const input = { ...schedule, nextUnpaidNumber: 4, installmentCount: null, endDate: "2027-05-31" };
  assert.deepEqual(buildContractSchedule(input).map(item => [item.number, item.dueDate]),
    [[4, "2027-04-30"], [5, "2027-05-31"]]);
  assert.equal(buildContractSchedule({ ...input, endDate: "2027-05-30" }).length, 1);
});

test("manual changes apply going forward, latest revision wins at the same number", () => {
  const revision = (effectiveInstallmentNumber, interestCents) => ({
    ...terms, effectiveInstallmentNumber, interestCents, amountCents: 9000 + interestCents,
  });
  const items = buildContractSchedule({
    ...schedule, revisions: [revision(5, 0), revision(3, 2000), revision(3, 1000)],
  });
  assert.deepEqual(items.map(item => [item.amountCents, item.interestCents]), [
    [12000, 3000], [12000, 3000], [10000, 1000], [10000, 1000], [9000, 0], [9000, 0],
  ]);
});

test("base amounts and revisions must be exact nonnegative components in a single currency", () => {
  for (const change of [
    { amountCents: 0, principalCents: 0, interestCents: 0 },
    { amountCents: -100 }, { amountCents: 12001 }, { principalCents: -1, interestCents: 12001 },
    { principalCents: 9000.5, interestCents: 2999.5 }, { currency: "usd" },
  ]) {
    assert.throws(() => buildContractSchedule({ ...schedule, ...change }));
    assert.throws(() => buildContractSchedule({ ...schedule, revisions: [
      { ...terms, effectiveInstallmentNumber: 2, ...change },
    ] }));
  }
  assert.throws(() => buildContractSchedule({ ...schedule, revisions: [
    { ...terms, currency: "USD", effectiveInstallmentNumber: 2 },
  ] }), /moneda/i);
});

test("invalid dates, missing start numbers and out-of-range revisions cannot generate debt", () => {
  for (const change of [
    { firstDueDate: "2027-02-29" }, { dueDay: 32 }, { nextUnpaidNumber: undefined },
    { nextUnpaidNumber: 0 }, { nextUnpaidNumber: 7 }, { installmentCount: null },
    { installmentCount: 0 }, { installmentCount: 1e9 }, { endDate: "2026-12-31" },
    { revisions: [{ ...terms, effectiveInstallmentNumber: 7 }] },
    { nextUnpaidNumber: 3, revisions: [{ ...terms, effectiveInstallmentNumber: 2 }] },
  ]) assert.throws(() => buildContractSchedule({ ...schedule, ...change }));
});
