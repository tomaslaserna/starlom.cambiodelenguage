import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const compiledModule = { exports: {} };
const source = readFileSync(new URL("../src/lib/treasury-tax-position.ts", import.meta.url), "utf8");
Function("module", "exports", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(compiledModule, compiledModule.exports);
const { buildTreasuryTaxPosition } = compiledModule.exports;

const accounts = [
  { id: "bank", accountType: "bank", currency: "ARS" },
  { id: "cash", accountType: "cash", currency: "ARS" },
];

test("tax position separates accrued VAT, actual deductions and pending cash reserve", () => {
  const result = buildTreasuryTaxPosition({
    vat: { salesVatDebit: 210000, debitNotesVat: 21000, creditNotesVat: 10000, purchaseVatCredit: 80000 },
    accounts,
    movements: [
      { accountId: "bank", currency: "ARS", direction: "inflow", amount: 1_000_000, concept: "Transferencia recibida", sourceType: "customer_payment" },
      { accountId: "bank", currency: "ARS", direction: "outflow", amount: 200_000, concept: "Pago proveedor", sourceType: "supplier_payment" },
      { accountId: "bank", currency: "ARS", direction: "outflow", amount: 20_000, concept: "Régimen de recaudación SIRCREB", sourceType: "manual" },
      { accountId: "bank", currency: "ARS", direction: "outflow", amount: 7_200, concept: "Impuesto Ley 25.413 débito y crédito", sourceType: "manual" },
      { accountId: "cash", currency: "ARS", direction: "inflow", amount: 400_000, concept: "Cobro efectivo", sourceType: "customer_payment" },
    ],
  });

  assert.equal(result.vat.accrued, 141000);
  assert.equal(result.sircreb.estimated, 20000);
  assert.equal(result.sircreb.actual, 20000);
  assert.equal(result.sircreb.pendingReserve, 0);
  assert.equal(result.bankTax.estimated, 7200);
  assert.equal(result.bankTax.actual, 7200);
  assert.equal(result.bankTax.pendingReserve, 0);
  assert.equal(result.totalPendingReserve, 141000);
  assert.equal(result.actualDeductions, 27200);
});

test("transfers, cash and identified tax debits do not inflate projected taxable bases", () => {
  const result = buildTreasuryTaxPosition({
    vat: { salesVatDebit: 0, debitNotesVat: 0, creditNotesVat: 0, purchaseVatCredit: 0 },
    accounts,
    movements: [
      { accountId: "bank", currency: "ARS", direction: "inflow", amount: 500_000, concept: "Transferencia entre cuentas", sourceType: "transfer" },
      { accountId: "bank", currency: "ARS", direction: "outflow", amount: 500_000, concept: "Transferencia entre cuentas", sourceType: "transfer" },
      { accountId: "bank", currency: "ARS", direction: "outflow", amount: 9_000, concept: "Impuesto Ley 25.413 crédito 0,6%", sourceType: "manual" },
      { accountId: "cash", currency: "ARS", direction: "outflow", amount: 100_000, concept: "Compra", sourceType: "manual" },
    ],
  });
  assert.equal(result.bankTax.creditBase, 0);
  assert.equal(result.bankTax.debitBase, 0);
  assert.equal(result.bankTax.estimated, 0);
  assert.equal(result.bankTax.actual, 9000);
  assert.equal(result.bankTax.pendingReserve, 0);
});

test("negative VAT is shown as credit and never reserved as a payable", () => {
  const result = buildTreasuryTaxPosition({
    vat: { salesVatDebit: 10000, debitNotesVat: 0, creditNotesVat: 3000, purchaseVatCredit: 20000 },
    accounts,
    movements: [],
  });
  assert.equal(result.vat.accrued, -13000);
  assert.equal(result.vat.pendingReserve, 0);
  assert.equal(result.vat.creditBalance, 13000);
});

test("missing fiscal data is explicit and is never presented as a zero liability", () => {
  const result = buildTreasuryTaxPosition({ vat: null, accounts, movements: [] });
  assert.equal(result.vat.available, false);
  assert.equal(result.vat.accrued, null);
  assert.equal(result.vat.pendingReserve, 0);
});
