import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);

test("Supabase schedules push dispatch every five minutes without exposing its secret", () => {
  const name = readdirSync(migrationsUrl).find((entry) => entry.endsWith("_mobile_push_scheduler.sql"));
  assert.ok(name, "missing mobile push scheduler migration");
  const sql = readFileSync(new URL(name, migrationsUrl), "utf8");
  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pg_cron/i);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pg_net/i);
  assert.match(sql, /cron\.schedule[\s\S]*'\*\/5 \* \* \* \*'/i);
  assert.match(sql, /vault\.decrypted_secrets[\s\S]*starlim_push_cron_secret/i);
  assert.match(sql, /starlim_push_cron_url/i);
  assert.equal(sql.includes("Bearer replace-me"), false);
  assert.equal(vercel.crons.some((cron) => cron.path === "/api/cron/push-notifications"), false);
});
