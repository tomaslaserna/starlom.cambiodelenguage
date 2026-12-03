import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migrationUrl = new URL("../../../supabase/migrations/20261203140000_tirra_action_proposals.sql", import.meta.url);

test("Tirra proposals are tenant scoped, short lived, retained for audit and idempotent", () => {
  const sql = readFileSync(migrationUrl, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.tirra_action_proposals/i);
  assert.match(sql, /empresa_id bigint NOT NULL/i);
  assert.match(sql, /user_id uuid NOT NULL/i);
  assert.match(sql, /action_type text NOT NULL[\s\S]*calendar_reminder[\s\S]*prospect_create/i);
  assert.match(sql, /status text NOT NULL[\s\S]*pending[\s\S]*confirmed[\s\S]*cancelled[\s\S]*expired[\s\S]*failed/i);
  assert.match(sql, /jsonb_typeof\(payload\) = 'object'/i);
  assert.match(sql, /jsonb_typeof\(result\) = 'object'/i);
  assert.match(sql, /INTERVAL '15 minutes'/i);
  assert.match(sql, /INTERVAL '90 days'/i);
  assert.match(sql, /UNIQUE \(empresa_id, user_id, id\)/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /current_setting\('app\.current_empresa_id'/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.tirra_action_proposals FROM (?:PUBLIC, )?anon, authenticated, service_role/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.tirra_action_proposals TO starlim_app/i);
  assert.match(sql, /CREATE INDEX[\s\S]*empresa_id[\s\S]*user_id[\s\S]*status/i);
});

test("proposal store owns row locking and returns an existing confirmed result", () => {
  const source = readFileSync(new URL("../src/lib/supervisor-lab/action-proposals.ts", import.meta.url), "utf8");
  assert.match(source, /FOR UPDATE/i);
  assert.match(source, /status === "confirmed"/);
  assert.match(source, /return[\s\S]*proposal\.result/);
  assert.match(source, /purge_after < NOW\(\)/i);
  assert.doesNotMatch(source, /purge_after < NOW\(\) AND status <> 'pending'/i);
});

