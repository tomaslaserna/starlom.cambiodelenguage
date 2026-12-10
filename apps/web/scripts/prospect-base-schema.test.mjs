import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);
const matches = readdirSync(migrationsUrl).filter((name) => name.endsWith("_shared_prospect_base.sql"));
const ownershipMatches = readdirSync(migrationsUrl).filter((name) => name.endsWith("_prospect_ownership.sql"));

test("shared prospect base migration is tenant scoped, auditable and idempotent", () => {
  assert.equal(matches.length, 1, `expected one migration, found ${matches.length}`);
  const sql = readFileSync(new URL(matches[0], migrationsUrl), "utf8");

  for (const column of ["address", "website", "source_key", "source_payload"]) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${column}`, "i"));
  }
  assert.match(sql, /UNIQUE INDEX[\s\S]*crm_leads[\s\S]*empresa_id[\s\S]*source_key/i);
  for (const table of ["crm_prospect_rounds", "crm_prospect_contacts", "crm_prospect_states"]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(sql, new RegExp(`CREATE POLICY ${table}_starlim_app_tenant`, "i"));
    assert.match(sql, new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM anon, authenticated, service_role`, "i"));
    assert.match(sql, new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO starlim_app`, "i"));
  }
  assert.match(sql, /UNIQUE INDEX[\s\S]*crm_prospect_rounds[\s\S]*WHERE status = 'open'/i);
  assert.match(sql, /UNIQUE[\s\S]*round_id[\s\S]*prospect_key/i);
  assert.match(sql, /contacted_by_name text NOT NULL/i);
  assert.match(sql, /excluded_reason[\s\S]*already_customer[\s\S]*service_rejected/i);
});

test("prospect ownership migration persists, audits and backfills tenant-safe assignments", () => {
  assert.equal(ownershipMatches.length, 1, `expected one ownership migration, found ${ownershipMatches.length}`);
  const sql = readFileSync(new URL(ownershipMatches[0], migrationsUrl), "utf8");

  for (const column of ["assigned_seller_id", "assigned_seller_name", "assigned_at", "assigned_by"]) {
    assert.match(sql, new RegExp(`ADD COLUMN IF NOT EXISTS ${column}`, "i"));
  }
  assert.match(sql, /assigned_seller_id uuid[\s\S]*REFERENCES public\.profiles\(id\)/i);
  assert.match(sql, /assigned_by uuid[\s\S]*REFERENCES public\.profiles\(id\)/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.crm_prospect_assignment_events/i);
  assert.match(sql, /event_type[\s\S]*claimed[\s\S]*assigned[\s\S]*transferred[\s\S]*backfilled/i);
  assert.match(sql, /CREATE INDEX[\s\S]*crm_prospect_assignment_events[\s\S]*empresa_id[\s\S]*assigned_seller_id/i);
  assert.match(sql, /ALTER TABLE public\.crm_prospect_assignment_events ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /CREATE POLICY crm_prospect_assignment_events_starlim_app_tenant/i);
  assert.match(sql, /current_setting\('app\.current_empresa_id'/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.crm_prospect_assignment_events FROM anon, authenticated, service_role/i);
  assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.crm_prospect_assignment_events TO starlim_app/i);
  assert.doesNotMatch(sql, /GRANT[\s\S]*crm_prospect_assignment_events[\s\S]*TO (anon|authenticated|service_role)/i);
  assert.match(sql, /ROW_NUMBER\(\)[\s\S]*PARTITION BY[\s\S]*empresa_id[\s\S]*prospect_key[\s\S]*contacted_at DESC/i);
  assert.match(sql, /event_type[\s\S]*'backfilled'/i);
  assert.match(sql, /ON CONFLICT[\s\S]*DO NOTHING/i);
});
