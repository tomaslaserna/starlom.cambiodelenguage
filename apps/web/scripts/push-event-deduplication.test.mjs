import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

test("parallel Administration retries reserve one delivery per subscription and cadence", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const userId = "11111111-1111-4111-8111-111111111111";
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE starlim_app;
    CREATE TABLE empresas(id bigint primary key); INSERT INTO empresas VALUES(1);
    CREATE TABLE profiles(id uuid primary key); INSERT INTO profiles VALUES('${userId}');`);
  await db.exec(readFileSync(new URL("../../../supabase/migrations/20261202180138_mobile_push_subscriptions.sql", import.meta.url), "utf8"));
  await db.exec("ALTER TABLE push_subscriptions ADD sales_enabled boolean DEFAULT false");
  await db.exec(readFileSync(new URL("../../../supabase/migrations/20261217040143_push_device_receipts.sql", import.meta.url), "utf8"));
  await db.exec(`INSERT INTO push_subscriptions(empresa_id,user_id,endpoint,p256dh,auth,calendar_enabled)
    SELECT 1,'${userId}','https://push.example/'||n,repeat('a',20),repeat('b',8),n<>3 FROM generate_series(1,3) n`);
  const payloads = [];
  const event = { companyId: 1, category: "calendar", userId, title: "E-cheq", body: "Pendiente",
    href: "/administration/treasury?echeq=91#echeq-91", eventKey: "administration:1:echeq:91:overdue:2026-12-06" };
  const aliases = {
    "web-push": { setVapidDetails() {}, sendNotification: async (sub, body) => payloads.push([sub.endpoint, JSON.parse(body).eventKey]) },
    "@/lib/db": { withCompanyContext: (_, run) => db.transaction(run) },
    "@/lib/env": { envValue: () => "test" },
    "@/lib/api-response": { ApiError: class ApiError extends Error {} },
    "@/lib/push-notifications": { issuePushReceiptToken: (companyId) => `${companyId}.${"s".repeat(43)}` },
    "@/lib/push-notification-events": { listDuePushEvents: async () => [event], isAdministrationPushCurrent: async () => true },
  };
  const source = readFileSync(new URL("../src/lib/push-notification-dispatcher.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  Function("require", "exports", js)(key => aliases[key], exports);
  const dispatch = exports.dispatchDuePushNotifications;
  const retries = await Promise.all([dispatch(), dispatch(), dispatch()]);
  assert.equal(retries.reduce((n, row) => n + row.skipped, 0), 4);
  assert.deepEqual(payloads.sort(), [["https://push.example/1", event.eventKey], ["https://push.example/2", event.eventKey]]);
  event.eventKey = "administration:1:echeq:91:overdue:2026-12-11";
  assert.equal((await dispatch()).sent, 2);
  assert.equal((await db.query("SELECT * FROM push_notification_deliveries WHERE delivered_at IS NOT NULL")).rows.length, 4);
  event.eventKey += ":lost-ack";
  await db.exec(`CREATE FUNCTION fail_ack() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'storage unavailable'; END $$;
    CREATE TRIGGER fail_ack BEFORE UPDATE ON push_notification_deliveries FOR EACH ROW EXECUTE FUNCTION fail_ack();`);
  await dispatch();
  await db.exec("DROP TRIGGER fail_ack ON push_notification_deliveries");
  assert.equal((await dispatch()).skipped, 2);
  assert.equal(payloads.length, 6);
  event.eventKey += ":disabled";
  aliases["@/lib/push-notification-events"].isAdministrationPushCurrent = async () => {
    await db.exec("UPDATE push_subscriptions SET calendar_enabled=false");
    return true;
  };
  assert.equal((await dispatch()).skipped, 2);
  assert.equal(payloads.length, 6);
});
