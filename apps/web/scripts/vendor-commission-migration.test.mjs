import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("HR vendors reads the hybrid ledger and links to seller profile", async () => {
  const [lib, page] = await Promise.all([read("lib/vendors-management.ts"), read("app/employees/vendors/page.tsx")]);
  assert.match(lib, /reconcileVendorCommissions/);
  assert.match(lib, /vendor_commission_entries/);
  assert.match(lib, /commission_available/);
  assert.doesNotMatch(lib, /FROM vendor_commissions/);
  assert.match(page, /\/sales-engine\/profile/);
  assert.match(page, /commissionAvailable/);
  assert.doesNotMatch(page, /salesTotal \* vendor\.commissionRate/);
});

test("legacy commission editor is retired but its table remains reversible", async () => {
  const [actions, page, migrations] = await Promise.all([
    read("app/employees/vendors/actions.ts"),
    read("app/employees/vendors/page.tsx"),
    read("lib/supervisor-lab/dot-data.ts"),
  ]);
  assert.doesNotMatch(actions, /saveVendorCommissionAction/);
  assert.doesNotMatch(page, /name="commissionRate"/);
  assert.match(migrations, /vendor_commissions: adminDataset/);
  assert.match(migrations, /vendor_commission_entries: adminDataset/);
  assert.match(migrations, /vendor_commission_policies: adminDataset/);
});

test("unresolved seller identities are visible without automatic attribution", async () => {
  const lib = await read("lib/vendors-management.ts");
  assert.match(lib, /seller_id IS NULL/);
  assert.match(lib, /unresolvedSales/);
  assert.match(lib, /DATE '2026-12-01'/);
});
