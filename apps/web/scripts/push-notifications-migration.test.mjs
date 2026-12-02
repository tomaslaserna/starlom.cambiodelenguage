import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);

function migrationSql() {
  const matches = readdirSync(migrationsUrl).filter((name) => name.endsWith("_mobile_push_subscriptions.sql"));
  assert.equal(matches.length, 1, `expected one mobile push migration, found ${matches.length}`);
  return readFileSync(new URL(matches[0], migrationsUrl), "utf8");
}

test("push subscriptions stay server-only and deduplicate endpoints and deliveries", async () => {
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

    const subscription = await db.query("SELECT id FROM push_subscriptions LIMIT 1");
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

    await assert.rejects(
      db.exec("UPDATE push_subscriptions SET collections_enabled = false, calendar_enabled = false"),
      /one_preference|push preference/i,
    );
  } finally {
    await db.close();
  }
});
