import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const path = new URL("../../../supabase/migrations/20261209222000_vendor_score.sql", import.meta.url);

test("vendor score migration creates versioned tenant-safe audit tables", () => {
  const sql = fs.readFileSync(path, "utf8");
  for (const table of ["vendor_score_policies", "vendor_portfolio_events", "vendor_score_snapshots", "vendor_score_contributions"]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(sql, new RegExp(`${table}_starlim_app_tenant`, "i"));
  }
  assert.match(sql, /UNIQUE NULLS NOT DISTINCT \(empresa_id, seller_id, period_end, superseded_at\)/i);
  assert.match(sql, /acquisition_weight[\s\S]{0,60}DEFAULT 25/i);
  assert.match(sql, /reactivation_weight[\s\S]{0,60}DEFAULT 20/i);
  assert.match(sql, /development_weight[\s\S]{0,60}DEFAULT 30/i);
  assert.match(sql, /collections_weight[\s\S]{0,60}DEFAULT 25/i);
  assert.match(sql, /DATE '2026-12-01'/i);
  assert.match(sql, /vendor_score_snapshots_policy_idx/i);
});
