import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrationsUrl = new URL("../../../supabase/migrations/", import.meta.url);

function migrationSql() {
  const matches = readdirSync(migrationsUrl)
    .filter((name) => name.endsWith("_operational_calendar.sql"))
    .sort();
  assert.equal(matches.length, 1, "expected one operational calendar migration");
  const sql = readFileSync(new URL(matches[0], migrationsUrl), "utf8");
  assert.match(sql, /app\.current_empresa_id/);
  assert.doesNotMatch(sql, /app\.empresa_id/);
  return sql;
}

async function createFixture(db) {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE ROLE starlim_app;

    CREATE TABLE empresas (id bigint PRIMARY KEY);
    CREATE TABLE profiles (
      id uuid PRIMARY KEY,
      username text,
      email text,
      full_name text,
      active boolean NOT NULL DEFAULT true
    );
    CREATE TABLE usuario_empresa (
      id_usuario uuid NOT NULL REFERENCES profiles(id),
      empresa_id bigint NOT NULL REFERENCES empresas(id),
      activo boolean NOT NULL DEFAULT true,
      PRIMARY KEY (id_usuario, empresa_id)
    );
    CREATE TABLE recordatorios (
      id bigserial PRIMARY KEY,
      titulo text NOT NULL,
      descripcion text NOT NULL DEFAULT '',
      prioridad text NOT NULL DEFAULT 'normal',
      fecha_creacion timestamptz NOT NULL DEFAULT now(),
      fecha_limite timestamptz,
      fecha_envio timestamptz,
      usuario text NOT NULL DEFAULT '',
      completado integer NOT NULL DEFAULT 0,
      recurrencia_tipo text NOT NULL DEFAULT 'unica',
      recurrencia_dia_mes integer,
      recurrencia_dia_semana integer,
      recurrencia_hora text,
      recurrencia_activa boolean NOT NULL DEFAULT false,
      empresa_id bigint NOT NULL REFERENCES empresas(id)
    );
    CREATE TABLE tareas_asignadas (
      id bigserial PRIMARY KEY,
      titulo text NOT NULL,
      descripcion text NOT NULL DEFAULT '',
      prioridad text NOT NULL DEFAULT 'normal',
      fecha_creacion timestamptz NOT NULL DEFAULT now(),
      fecha_limite timestamptz,
      fecha_envio timestamptz,
      asignado_por text NOT NULL,
      asignado_a text NOT NULL,
      completado integer NOT NULL DEFAULT 0,
      mensaje_completado text NOT NULL DEFAULT '',
      fecha_completado timestamptz,
      recurrencia_tipo text NOT NULL DEFAULT 'unica',
      recurrencia_dia_mes integer,
      recurrencia_dia_semana integer,
      recurrencia_hora text,
      recurrencia_activa boolean NOT NULL DEFAULT false,
      empresa_id bigint NOT NULL REFERENCES empresas(id)
    );

    INSERT INTO empresas VALUES (1), (2);
    INSERT INTO profiles (id, username, email, full_name) VALUES
      ('00000000-0000-4000-8000-000000000001', 'augusto', 'augusto@example.com', 'Augusto'),
      ('00000000-0000-4000-8000-000000000002', 'lucas', 'lucas@example.com', 'Lucas'),
      ('00000000-0000-4000-8000-000000000003', 'otro', 'otro@example.com', 'Otro');
    INSERT INTO usuario_empresa VALUES
      ('00000000-0000-4000-8000-000000000001', 1, true),
      ('00000000-0000-4000-8000-000000000002', 1, true),
      ('00000000-0000-4000-8000-000000000003', 2, true);
    INSERT INTO recordatorios (
      titulo, descripcion, prioridad, fecha_limite, usuario, empresa_id
    ) VALUES ('Cobrar a cliente', 'Llamar antes', 'alta', '2026-12-03T13:00:00Z', 'augusto', 1);
    INSERT INTO tareas_asignadas (
      titulo, descripcion, prioridad, fecha_limite, asignado_por, asignado_a, empresa_id
    ) VALUES ('Preparar pedido', 'Controlar cantidades', 'urgente', '2026-12-03T15:00:00Z', 'augusto', 'lucas', 1);
  `);
}

test("operational calendar backfills legacy tasks once and keeps legacy writers synchronized", async () => {
  const db = new PGlite();
  try {
    await createFixture(db);
    const sql = migrationSql();
    await db.exec(sql);

    const activities = await db.query(`
      SELECT source_type, source_id, creator_profile_id, owner_profile_id, assignee_profile_id
      FROM calendar_activities
      ORDER BY source_type, source_id
    `);
    assert.equal(activities.rows.length, 2);
    assert.equal(activities.rows[0].source_type, "recordatorio");
    assert.equal(activities.rows[0].owner_profile_id, "00000000-0000-4000-8000-000000000001");
    assert.equal(activities.rows[1].source_type, "tarea_asignada");
    assert.equal(activities.rows[1].creator_profile_id, "00000000-0000-4000-8000-000000000001");
    assert.equal(activities.rows[1].assignee_profile_id, "00000000-0000-4000-8000-000000000002");

    await db.exec(sql);
    const rerun = await db.query("SELECT count(*)::int AS count FROM calendar_activities");
    assert.equal(rerun.rows[0].count, 2);

    await db.exec(`
      INSERT INTO recordatorios (titulo, usuario, fecha_limite, empresa_id)
      VALUES ('Nuevo recordatorio', 'augusto', '2026-12-04T12:00:00Z', 1)
    `);
    const mirrored = await db.query(`
      SELECT count(*)::int AS count
      FROM calendar_activities
      WHERE source_type = 'recordatorio' AND source_id = '2'
    `);
    assert.equal(mirrored.rows[0].count, 1);

    await db.exec("UPDATE recordatorios SET titulo = 'Recordatorio corregido' WHERE id = 2");
    const updates = await db.query(`
      SELECT count(*)::int AS count
      FROM calendar_activity_events e
      JOIN calendar_activities a ON a.id = e.activity_id
      WHERE a.source_type = 'recordatorio'
        AND a.source_id = '2'
        AND e.event_type = 'legacy_updated'
    `);
    assert.equal(updates.rows[0].count, 1);
  } finally {
    await db.close();
  }
});

test("operational calendar enforces tenant-safe structure, grants and leading indexes", async () => {
  const db = new PGlite();
  try {
    await createFixture(db);
    await db.exec(migrationSql());

    const privileges = await db.query(`
      SELECT
        has_table_privilege('anon', 'calendar_activities', 'SELECT') AS anon_select,
        has_table_privilege('authenticated', 'calendar_activities', 'SELECT') AS authenticated_select,
        has_table_privilege('service_role', 'calendar_activities', 'SELECT') AS service_select,
        has_table_privilege('starlim_app', 'calendar_activities', 'SELECT') AS app_select,
        has_table_privilege('starlim_app', 'calendar_activity_events', 'INSERT') AS app_insert_event
    `);
    assert.deepEqual(privileges.rows[0], {
      anon_select: false,
      authenticated_select: false,
      service_select: false,
      app_select: true,
      app_insert_event: true,
    });

    const rls = await db.query(`
      SELECT relname, relrowsecurity
      FROM pg_class
      WHERE relname IN ('calendar_activities', 'calendar_activity_events')
      ORDER BY relname
    `);
    assert.deepEqual(rls.rows, [
      { relname: "calendar_activities", relrowsecurity: true },
      { relname: "calendar_activity_events", relrowsecurity: true },
    ]);

    const auditForeignKey = await db.query(`
      SELECT count(*)::int AS count
      FROM pg_constraint
      WHERE conrelid = 'calendar_activity_events'::regclass
        AND contype = 'f'
        AND confrelid = 'calendar_activities'::regclass
    `);
    assert.equal(auditForeignKey.rows[0].count, 1);

    await assert.rejects(
      db.exec(`
        INSERT INTO calendar_activities (
          empresa_id, kind, title, source_type, source_id
        ) VALUES (1, 'reminder', 'Duplicado', 'recordatorio', '1')
      `),
      /unique/i,
    );

    const indexes = await db.query(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'calendar_activities_company_assignee_time_idx',
          'calendar_activities_company_creator_time_idx',
          'calendar_activities_source_unique_idx'
        )
      ORDER BY indexname
    `);
    assert.deepEqual(indexes.rows, [
      { indexname: "calendar_activities_company_assignee_time_idx" },
      { indexname: "calendar_activities_company_creator_time_idx" },
      { indexname: "calendar_activities_source_unique_idx" },
    ]);
  } finally {
    await db.close();
  }
});
