import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("commission reconciliation is tenant-scoped, idempotent and based on operational adjustments", async () => {
  const source = await read("lib/vendor-commissions.ts");

  assert.match(source, /export async function reconcileVendorCommissionsTx/);
  assert.match(source, /export async function reconcileVendorCommissions/);
  assert.match(source, /export async function ensureVendorCommissionBackfill/);
  assert.match(source, /classifyCommissionSales/);
  assert.match(source, /calculateCommissionAmounts/);
  assert.match(source, /vendor_commission_events/);
  assert.match(source, /policy_id = EXCLUDED\.policy_id/);
  assert.match(source, /pedido\.entregado/);
  assert.match(source, /sid\.fiscal = false OR sid\.operational_document_id IS NULL/);
  assert.match(source, /ON CONFLICT \(empresa_id, sale_id\) DO UPDATE/i);
  assert.match(source, /pg_advisory_xact_lock/i);
  assert.match(source, /vendor-commissions:\$\{companyId\}`/);
  assert.match(source, /vendor_identity\.unresolved/);
  assert.match(source, /origin_seller_id/);
  assert.match(source, /commission_eligible/);
  assert.match(source, /initial_cycle_type/);
  assert.match(source, /ownership_cycle_started_at/);
  assert.match(source, /prior_adjustment\.gross_delta/);
  assert.match(source, /source_net_amount/);
  assert.match(source, /gross_profit_snapshot/);
  assert.match(source, /profit_current/);
  assert.match(source, /profitCurrent:\s*number\(row\.profit_current\)/);
  assert.match(source, /calculateCommissionAmounts\(\{[\s\S]*profitCurrent:\s*sale\.profitCurrent/);
  assert.doesNotMatch(source, /\b(?:s|prior)\.net_amount\b/);
});

test("only registered cash and cleared echecks release commission, net of reversals", async () => {
  const source = await read("lib/vendor-commissions.ts");

  assert.match(source, /payment\.status::text = 'registrado'/i);
  assert.match(source, /LOWER\(payment\.method\) (?:NOT IN|<> ALL)/i);
  assert.match(source, /admin_echeqs/i);
  assert.match(source, /echeq\.status = 'cleared'/i);
  assert.match(source, /SUM\(movement\.credit - movement\.debit\)/i);
  assert.match(source, /LEAST\([^)]*gross_current/i);
});

test("credit reallocations preserve real payment provenance instead of inventing collectible cash", async () => {
  const source = await read("lib/customer-accounts.ts");

  assert.match(source, /resolveCustomerCreditPaymentSources/);
  assert.match(source, /payment_id::text AS payment_id/i);
  assert.match(source, /available_amount/i);
  const applySection = source.slice(source.indexOf("export async function applyCustomerCredit"), source.indexOf("async function postAllocatedCustomerPayment"));
  assert.match(applySection, /payment_id, movement_date, debit, credit/i);
  assert.match(applySection, /source\.paymentId/i);
});

test("delivery, collections, echeck settlement and sales notes reconcile the ledger", async () => {
  const [orders, accounts, finance, notes, salesAdmin] = await Promise.all([
    read("lib/orders.ts"),
    read("lib/customer-accounts.ts"),
    read("lib/finance.ts"),
    read("lib/sales-documents.ts"),
    read("lib/sales-admin.ts"),
  ]);

  assert.match(orders, /reconcileVendorCommissionsTx\(client, session\.companyId, \{ saleId: id \}\)/);
  assert.ok((accounts.match(/reconcileVendorCommissionsTx/g) ?? []).length >= 4);
  assert.match(finance, /reconcileVendorCommissionsTx\(client, session\.companyId/);
  assert.match(notes, /reconcileVendorCommissionsTx\(client, session\.companyId, \{ saleId: input\.saleId \}\)/);
  assert.match(salesAdmin, /reconcileVendorCommissionsTx\(client, session\.companyId, \{ saleId: input\.id \}\)/);
  assert.match(salesAdmin, /reconcileVendorCommissionsTx\(client, session\.companyId, \{ saleId: id \}\)/);
});
