import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);
const matches = readdirSync(migrationsUrl).filter((name) => name.endsWith("_vendor_hybrid_commissions.sql"));

test("hybrid commissions use a tenant-safe UUID ledger and a versioned policy", () => {
  assert.equal(matches.length, 1, `expected one hybrid commission migration, found ${matches.length}`);
  const sql = readFileSync(new URL(matches[0], migrationsUrl), "utf8");

  assert.match(sql, /ALTER TABLE public\.clients[\s\S]*ADD COLUMN IF NOT EXISTS origin_seller_id uuid/i);
  assert.match(sql, /ALTER TABLE public\.clients[\s\S]*ADD COLUMN IF NOT EXISTS assigned_seller_id uuid/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS origin_seller_assigned_at timestamptz/i);
  assert.match(sql, /ALTER TABLE public\.usuario_empresa[\s\S]*commission_eligible boolean/i);

  for (const table of ["vendor_commission_policies", "vendor_commission_entries", "vendor_commission_events"]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(sql, new RegExp(`CREATE POLICY ${table}_starlim_app_tenant`, "i"));
    assert.match(sql, new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM anon, authenticated, service_role`, "i"));
    assert.match(sql, new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO starlim_app`, "i"));
  }

  assert.match(sql, /UNIQUE \(empresa_id, sale_id\)/i);
  assert.match(sql, /effective_from date NOT NULL/i);
  assert.match(sql, /recovery_days integer NOT NULL/i);
  assert.match(sql, /new_first_rate numeric\(5,2\) NOT NULL/i);
  assert.match(sql, /new_second_rate numeric\(5,2\) NOT NULL/i);
  assert.match(sql, /recovered_second_rate numeric\(5,2\) NOT NULL/i);
  assert.match(sql, /VALUES[\s\S]*DATE '2026-12-01'[\s\S]*90[\s\S]*10[\s\S]*50[\s\S]*10[\s\S]*10[\s\S]*30[\s\S]*10/i);
});

test("commission permissions separate own profile from sensitive team visibility", () => {
  const sql = readFileSync(new URL(matches[0], migrationsUrl), "utf8");
  const routeAuth = readFileSync(new URL("../src/lib/route-auth.ts", import.meta.url), "utf8");

  assert.match(sql, /'comisiones\.ver_propia'[\s\S]*FALSE/i);
  assert.match(sql, /'comisiones\.ver_todas'[\s\S]*TRUE/i);
  assert.match(sql, /'vendedor'::public\.user_role,\s*'comisiones\.ver_propia'/i);
  assert.match(sql, /'operador'::public\.user_role,\s*'comisiones\.ver_propia'/i);
  assert.match(routeAuth, /export const COMMISSIONS_OWN_READ_PERMISSION[\s\S]*resource:\s*"comisiones"[\s\S]*action:\s*"ver_propia"/i);
  assert.match(routeAuth, /export const COMMISSIONS_ALL_READ_PERMISSION[\s\S]*resource:\s*"comisiones"[\s\S]*action:\s*"ver_todas"/i);
});

test("seller aliases are canonicalized and UUID backfill is ambiguity-safe", () => {
  const sql = readFileSync(new URL(matches[0], migrationsUrl), "utf8");

  for (const canonical of ["Lucas La Serna", "Augusto Finocchietti", "Matias Ferrer", "Francisco Valdes"]) {
    assert.match(sql, new RegExp(canonical, "i"));
  }
  assert.match(sql, /HAVING COUNT\(DISTINCT p\.id\) = 1/i);
  assert.match(sql, /UPDATE public\.sales[\s\S]*seller_id/i);
  assert.match(sql, /UPDATE public\.clients[\s\S]*origin_seller_id/i);
  assert.match(sql, /UPDATE public\.clients[\s\S]*assigned_seller_id/i);
  assert.match(sql, /CREATE TRIGGER clients_sync_seller_ids/i);
  assert.match(sql, /Matias Ferrer[\s\S]*Francisco Valdes/i);
});
