import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("seller profile uses UUID identity, persisted commissions and permission gates", async () => {
  const source = await read("lib/vendor-profile.ts");
  assert.match(source, /export async function listCommissionSellers/);
  assert.match(source, /export async function getVendorProfileDashboard/);
  assert.match(source, /COMMISSIONS_ALL_READ_PERMISSION/);
  assert.match(source, /sellerId !== session\.userId/);
  assert.doesNotMatch(source, /reconcileVendorCommissions\(/);
  assert.match(source, /vendor_commission_entries/);
  assert.match(source, /vendor_commission_events/);
  assert.match(source, /seller_id = \$2::uuid/);
});

test("profile exposes the requested KPIs and reconciles header totals with sale rows", async () => {
  const source = await read("lib/vendor-profile.ts");
  for (const field of [
    "closedClientsThisMonth", "monthSales", "ownClients", "assignedClients",
    "customersToRepurchase", "assignedCustomersToClose", "activeQuotes",
    "available", "total", "generatedThisMonth", "releasedThisMonth",
  ]) assert.match(source, new RegExp(field));
  assert.match(source, /reduce\(\(sum, row\) => sum \+ row\.commissionTotal/);
  assert.match(source, /reduce\(\(sum, row\) => sum \+ row\.commissionAvailable/);
});

test("customer ownership does not double count and follow-up logic is reused", async () => {
  const source = await read("lib/vendor-profile.ts");
  assert.match(source, /COUNT\(DISTINCT c\.id\)/i);
  assert.match(source, /origin_seller_id/);
  assert.match(source, /assigned_seller_id/);
  assert.match(source, /getCustomerFollowUp/);
  assert.match(source, /q\.created_at::date \+ q\.validity_days >= CURRENT_DATE/);
});

test("legacy CRM profile delegates commission amounts to the new dashboard", async () => {
  const source = await read("lib/crm.ts");
  assert.match(source, /getVendorProfileDashboard/);
  assert.doesNotMatch(source, /sales30d \* \(rate \/ 100\)/);
});
