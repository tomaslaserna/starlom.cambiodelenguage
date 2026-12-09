import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const sql = fs.readFileSync(new URL("../../../supabase/migrations/20261209223000_la_criolla_reactivation.sql", import.meta.url), "utf8");

test("La Criolla correction is guarded, score-only and transfers ownership forward", () => {
  assert.match(sql, /8078ca1b-bc5f-4cfd-bc94-937e126e8fa8/i);
  assert.match(sql, /P-0158/);
  assert.match(sql, /P-0382/);
  assert.match(sql, /76/);
  assert.match(sql, /reactivation_score/);
  assert.match(sql, /score_units[\s\S]+0\.5/i);
  assert.match(sql, /commission_eligible[\s\S]+FALSE/i);
  assert.match(sql, /Francisco Valdes/i);
  assert.match(sql, /origin_seller_assigned_at = now\(\)/i);
  assert.doesNotMatch(sql, /INSERT INTO public\.vendor_commission_entries/i);
  assert.match(sql, /CASA CRIOLLA URCA/i);
  assert.match(sql, /augusto_id/i);
  assert.match(sql, /origin_seller_id = augusto_id/i);
  assert.match(sql, /FOR UPDATE/i);
});
