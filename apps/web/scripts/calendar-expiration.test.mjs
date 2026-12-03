import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("las consultas activas omiten cerradas y vencidas hace más de siete días", () => {
  const tasks = readFileSync(new URL("src/lib/tasks.ts", root), "utf8");
  assert.match(tasks, /workflow_status NOT IN \('completed', 'cancelled'\)/);
  assert.match(tasks, /interval '7 days'/);
  assert.match(tasks, /COALESCE\(a\.due_at, a\.remind_at, a\.starts_at\)/);
});
test("la migración archiva vencidas con auditoría y cron diario", () => {
  const migrations = new URL("../../supabase/migrations/", root);
  const file = readdirSync(migrations).find((name) => name.endsWith("_expire_stale_calendar_activities.sql"));
  assert.ok(file, "falta la migración de vencidas");
  const sql = readFileSync(new URL(file, migrations), "utf8");

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.expire_stale_calendar_activities\(\)/i);
  assert.match(sql, /workflow_status IN \('planned', 'in_progress', 'waiting'\)/i);
  assert.match(sql, /COALESCE\(due_at, remind_at, starts_at\) <= now\(\) - interval '7 days'/i);
  assert.match(sql, /workflow_status = 'cancelled'/i);
  assert.match(sql, /Vencida automáticamente después de 7 días/i);
  assert.match(sql, /INSERT INTO public\.calendar_activity_events/i);
  assert.match(sql, /'auto_cancelled_expired'/i);
  assert.match(sql, /cron\.schedule/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.expire_stale_calendar_activities\(\)/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.sync_legacy_recordatorio_to_calendar\(\)/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.sync_legacy_tarea_to_calendar\(\)/i);
  assert.match(sql, /SELECT public\.expire_stale_calendar_activities\(\)/i);
});
