import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const migrationUrl = new URL("../../../supabase/migrations/20261211153307_vendor_commission_profit_basis.sql", import.meta.url);
const profile = readFileSync(new URL("../src/lib/vendor-profile.ts", import.meta.url), "utf8");
const table = readFileSync(new URL("../src/app/sales-engine/profile/vendor-commission-table.tsx", import.meta.url), "utf8");
const crm = readFileSync(new URL("../src/lib/crm.ts", import.meta.url), "utf8");

test("the ledger persists an explicit profit basis and corrects invalid historical ownership", () => {
  assert.equal(existsSync(migrationUrl), true, "missing profit-basis migration");
  if (!existsSync(migrationUrl)) return;
  const migration = readFileSync(migrationUrl, "utf8");
  assert.match(migration, /profit_base_snapshot numeric\(14,2\)/i);
  assert.match(migration, /current_profit_base numeric\(14,2\)/i);
  assert.match(migration, /P-0392/);
  assert.match(migration, /P-0396/);
  assert.match(migration, /DELETE FROM public\.vendor_commission_entries/i);
});

test("the seller profile labels and calculates the base as profit", () => {
  assert.match(profile, /profitBase: number/);
  assert.match(profile, /current_profit_base/);
  assert.match(table, /Ganancia base/);
  assert.doesNotMatch(table, /Venta neta/);
  assert.match(crm, /commissionProfitBase/);
  assert.doesNotMatch(crm, /commissionNetBase/);
});

test("the commission policy changes prospectively to 20 50 20 and 20 30 20", () => {
  assert.equal(existsSync(migrationUrl), true, "missing commission policy migration");
  if (!existsSync(migrationUrl)) return;
  const migration = readFileSync(migrationUrl, "utf8");
  assert.match(migration, /DATE\s+'2026-12-11'/i);
  assert.match(migration, /2026-12-11[^;]*20[^;]*50[^;]*20[^;]*20[^;]*30[^;]*20/is);
  assert.match(migration, /ON CONFLICT\s*\(empresa_id, effective_from\)\s*DO UPDATE/is);
});
