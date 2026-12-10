import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const migration = new URL("../../../supabase/migrations/20261210193000_live_sales_race.sql", import.meta.url);

test("sales race migration creates tenant-safe goals, audit and participants", () => {
  const sql = fs.readFileSync(migration, "utf8");
  for (const table of ["sales_team_goals", "sales_team_goal_events", "sales_race_participants"]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"));
    assert.match(sql, new RegExp(`${table}_starlim_app_tenant`, "i"));
  }
  assert.match(sql, /UNIQUE\s*\(empresa_id, period\)/i);
  assert.match(sql, /UNIQUE\s*\(empresa_id, profile_id\)/i);
  assert.match(sql, /goal_amount[\s\S]{0,80}CHECK\s*\(goal_amount\s*>=\s*0\)/i);
  assert.match(sql, /30000000/i);
  for (const name of ["Augusto Finocchietti", "Lucas La Serna", "Matias Ferrer", "Francisco Valdes"]) {
    assert.match(sql, new RegExp(name, "i"));
  }
  assert.match(sql, /JOIN public\.usuario_empresa ue ON ue\.id_usuario = p\.id/i);
  assert.doesNotMatch(sql, /\bp\.empresa_id/);
});
