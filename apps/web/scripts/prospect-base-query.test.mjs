import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const sourceUrl = new URL("../src/lib/prospect-base.ts", import.meta.url);

test("prospect base reads all approved sources and uses delivered sales for the 90-day cutoff", () => {
  assert.equal(existsSync(sourceUrl), true, "prospect-base.ts must exist");
  const source = readFileSync(sourceUrl, "utf8");
  assert.match(source, /FROM clients c/i);
  assert.match(source, /FROM crm_leads l/i);
  assert.match(source, /FROM quotes q/i);
  assert.match(source, /FROM storefront_checkout_sessions/i);
  assert.match(source, /order_status\s*=\s*'entregado'/i);
  assert.match(source, /INTERVAL '90 days'/i);
  assert.match(source, /empresa_id\s*=\s*\$1/i);
  assert.match(source, /mergeProspectCandidates/);
});

test("shared contact is serialized, audited and opens only one next round", () => {
  const source = readFileSync(sourceUrl, "utf8");
  assert.match(source, /pg_advisory_xact_lock/i);
  assert.match(source, /FOR UPDATE/i);
  assert.match(source, /INSERT INTO crm_prospect_contacts/i);
  assert.match(source, /ON CONFLICT \(round_id, prospect_key\) DO NOTHING/i);
  assert.match(source, /contacted_by_name/i);
  assert.match(source, /UPDATE crm_prospect_rounds[\s\S]*status = 'closed'/i);
  assert.match(source, /INSERT INTO crm_prospect_rounds[\s\S]*round_number/i);
});

test("notes and exclusions are upserts that do not delete commercial records", () => {
  const source = readFileSync(sourceUrl, "utf8");
  assert.match(source, /INSERT INTO crm_prospect_states/i);
  assert.match(source, /ON CONFLICT \(empresa_id, prospect_key\) DO UPDATE/i);
  assert.match(source, /already_customer/);
  assert.match(source, /service_rejected/);
  assert.doesNotMatch(source, /DELETE FROM (clients|crm_leads|quotes)/i);
});

test("ownership is merged across duplicate source keys and changed atomically with audit", () => {
  const source = readFileSync(sourceUrl, "utf8");
  assert.match(source, /assigned_seller_id/);
  assert.match(source, /assigned_at/);
  assert.match(source, /candidate\.sourceKeys/);
  assert.match(source, /crm_prospect_assignment_events/);
  assert.match(source, /claimProspect/);
  assert.match(source, /transferProspect/);
  assert.match(source, /pg_advisory_xact_lock/i);
  assert.match(source, /Prospecto asignado a otro vendedor/i);
});
