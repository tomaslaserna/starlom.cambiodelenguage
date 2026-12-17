import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);

function migrationSql() {
  const matches = readdirSync(migrationsUrl).filter((name) =>
    name.endsWith("_mobile_push_subscriptions.sql")
    || name.endsWith("_mobile_push_foreign_key_indexes.sql")
    || name.endsWith("_actionable_push_notifications.sql")
    || name.endsWith("_push_device_receipts.sql"),
  ).sort();
  assert.ok(matches.length >= 1, "expected mobile push migrations");
  return matches.map((name) => readFileSync(new URL(name, migrationsUrl), "utf8")).join("\n");
}

test("push subscriptions stay server-only and deduplicate endpoints and deliveries", async () => {
  assert.match(
    migrationSql(),
    /UPDATE\s+public\.push_notification_deliveries[\s\S]*send_attempts\s*=\s*2[\s\S]*delivered_at\s+IS\s+NOT\s+NULL/i,
    "accepted historical deliveries must not be retried after the receipt migration",
  );
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE ROLE starlim_app;
      CREATE TABLE empresas (id bigint PRIMARY KEY);
      CREATE TABLE profiles (id uuid PRIMARY KEY);
      CREATE TABLE usuario_empresa (
        id_usuario uuid NOT NULL,
        empresa_id bigint NOT NULL,
        activo boolean NOT NULL DEFAULT true,
        PRIMARY KEY (id_usuario, empresa_id)
      );
    `);
    await db.exec(migrationSql());

    const privileges = await db.query(`
      SELECT
        has_table_privilege('anon', 'push_subscriptions', 'SELECT') AS anon_select,
        has_table_privilege('authenticated', 'push_subscriptions', 'SELECT') AS authenticated_select
    `);
    assert.equal(privileges.rows[0].anon_select, false);
    assert.equal(privileges.rows[0].authenticated_select, false);

    await db.exec(`
      INSERT INTO empresas VALUES (1);
      INSERT INTO profiles VALUES ('00000000-0000-4000-8000-000000000001');
      INSERT INTO usuario_empresa VALUES ('00000000-0000-4000-8000-000000000001', 1, true);
      INSERT INTO push_subscriptions (
        empresa_id, user_id, endpoint, p256dh, auth, collections_enabled, calendar_enabled
      ) VALUES (
        1, '00000000-0000-4000-8000-000000000001', 'https://push.example/device', repeat('p', 65), repeat('a', 16), true, true
      );
    `);

    await assert.rejects(
      db.exec(`
        INSERT INTO push_subscriptions (empresa_id, user_id, endpoint, p256dh, auth)
        VALUES (1, '00000000-0000-4000-8000-000000000001', 'https://push.example/device', repeat('q', 65), repeat('b', 16))
      `),
      /unique/i,
    );

    const subscription = await db.query("SELECT id, sales_enabled FROM push_subscriptions LIMIT 1");
    assert.equal(subscription.rows[0].sales_enabled, true);
    const id = subscription.rows[0].id;
    await db.query(
      "INSERT INTO push_notification_deliveries (subscription_id, empresa_id, user_id, event_key, category) VALUES ($1, 1, '00000000-0000-4000-8000-000000000001', 'calendar:task:1:2026-12-02T12:00', 'calendar')",
      [id],
    );
    await assert.rejects(
      db.query(
        "INSERT INTO push_notification_deliveries (subscription_id, empresa_id, user_id, event_key, category) VALUES ($1, 1, '00000000-0000-4000-8000-000000000001', 'calendar:task:1:2026-12-02T12:00', 'calendar')",
        [id],
      ),
      /unique/i,
    );

    const receiptColumns = await db.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'push_notification_deliveries'
        AND column_name IN ('device_received_at', 'send_attempts', 'last_sent_at')
      ORDER BY column_name
    `);
    assert.deepEqual(receiptColumns.rows, [
      { column_name: 'device_received_at' },
      { column_name: 'last_sent_at' },
      { column_name: 'send_attempts' },
    ]);

    await assert.rejects(
      db.exec("UPDATE push_subscriptions SET collections_enabled = false, sales_enabled = false, calendar_enabled = false"),
      /one_preference|push preference/i,
    );

    await db.query(
      "INSERT INTO push_notification_deliveries (subscription_id, empresa_id, user_id, event_key, category) VALUES ($1, 1, '00000000-0000-4000-8000-000000000001', 'sales:quote:1:2026-12-09', 'sales')",
      [id],
    );

    const uncovered = await db.query(`
      SELECT con.conname
      FROM pg_constraint con
      WHERE con.contype = 'f'
        AND con.conrelid IN ('push_subscriptions'::regclass, 'push_notification_deliveries'::regclass)
        AND NOT EXISTS (
          SELECT 1 FROM pg_index idx
          WHERE idx.indrelid = con.conrelid
            AND con.conkey <@ idx.indkey::smallint[]
        )
      ORDER BY con.conname
    `);
    assert.deepEqual(uncovered.rows, []);

    const expectedIndexes = await db.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'push_subscriptions_user_idx',
          'push_notification_deliveries_user_idx',
          'push_notification_deliveries_subscription_tenant_idx'
        )
      ORDER BY indexname
    `);
    assert.deepEqual(expectedIndexes.rows, [
      { indexname: 'push_notification_deliveries_subscription_tenant_idx' },
      { indexname: 'push_notification_deliveries_user_idx' },
      { indexname: 'push_subscriptions_user_idx' },
    ]);
  } finally {
    await db.close();
  }
});
