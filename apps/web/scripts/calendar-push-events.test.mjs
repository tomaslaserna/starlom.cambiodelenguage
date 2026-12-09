import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const activityId = "11111111-1111-4111-8111-111111111111";
const assigneeId = "00000000-0000-4000-8000-000000000002";

function loadEvents({ recipients = [], activities = [] } = {}) {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "@/lib/collections": { listSalesToCollect: async () => [] },
    "@/lib/customer-follow-up": { getCustomerFollowUp: async () => ({ groups: {} }) },
    "@/lib/db": {
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1, name: "Starlim" }] }) }),
      queryWithCompanyContext: async (_companyId, sql) => {
        if (/push_subscriptions/i.test(sql)) return { rows: recipients };
        const selectsPersonalOwner = /COALESCE\(a\.assignee_profile_id,\s*a\.owner_profile_id\)/i.test(sql);
        return { rows: activities.filter((activity) => !activity.personal || selectsPersonalOwner) };
      },
    },
    "@/lib/route-auth": { sessionCanReadCollections: async () => false },
    "@/lib/timezone": {
      BUSINESS_TIME_ZONE: "America/Argentina/Buenos_Aires",
      localDateIso: () => "2026-12-02",
    },
  };
  Function("require", "module", "exports", compiled)((specifier) => aliases[specifier] ?? require(specifier), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

test("calendar push targets only the active same-company assignee and deep-links to the activity", async () => {
  const recipients = [
    { user_id: assigneeId, username: "operador", email: "o@example.com", display_name: "Operador", role: "operador", collections_enabled: true, calendar_enabled: true },
    { user_id: "00000000-0000-4000-8000-000000000003", username: "otro", email: "x@example.com", display_name: "Otro", role: "operador", collections_enabled: true, calendar_enabled: true },
  ];
  const events = loadEvents({
    recipients,
    activities: [{ id: activityId, recipient_user_id: assigneeId, scheduled_at: "2026-12-02T12:02:00.000Z", title: "Revisar stock" }],
  });

  const due = await events.listDuePushEvents(new Date("2026-12-02T12:05:00.000Z"));

  assert.deepEqual(due, [{
    eventKey: `calendar:${activityId}:2026-12-02T12:02:00.000Z`,
    companyId: 1,
    userId: assigneeId,
    category: "calendar",
    title: "Recordatorio de calendario",
    body: "Revisar stock",
    href: `/calendar?activity=${activityId}`,
  }]);
  assert.equal(JSON.stringify(due).includes("cliente"), false);
});

test("personal calendar reminders notify their owner", async () => {
  const ownerId = "00000000-0000-4000-8000-000000000001";
  const personalActivityId = "22222222-2222-4222-8222-222222222222";
  const due = await loadEvents({
    recipients: [
      { user_id: ownerId, username: "augusto", email: "a@example.com", display_name: "Augusto", role: "administrador", collections_enabled: true, calendar_enabled: true },
    ],
    activities: [
      {
        id: personalActivityId,
        recipient_user_id: ownerId,
        scheduled_at: "2026-12-03T18:10:00.000Z",
        title: "Saludar a los chicos",
        description: "Detalle privado que no debe salir del ERP",
        personal: true,
      },
    ],
  }).listDuePushEvents(new Date("2026-12-03T18:10:30.000Z"));

  assert.deepEqual(due, [{
    eventKey: `calendar:${personalActivityId}:2026-12-03T18:10:00.000Z`,
    companyId: 1,
    userId: ownerId,
    category: "calendar",
    title: "Recordatorio de calendario",
    body: "Saludar a los chicos",
    href: `/calendar?activity=${personalActivityId}`,
  }]);
  assert.equal(JSON.stringify(due).includes("Detalle privado"), false);
});

test("calendar push SQL excludes closed and cross-company activities while supporting personal owners", () => {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  assert.match(source, /FROM calendar_activities/i);
  assert.doesNotMatch(source, /FROM recordatorios|FROM tareas_asignadas/i);
  assert.match(source, /workflow_status IN \('planned',\s*'in_progress',\s*'waiting'\)/i);
  assert.match(source, /COALESCE\(a\.assignee_profile_id,\s*a\.owner_profile_id\) IS NOT NULL/i);
  assert.match(source, /ue\.empresa_id = a\.empresa_id/i);
});

test("calendar pushes recover reminders missed by a delayed cron run", () => {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  assert.match(source, /24\s*\*\s*60\s*\*\s*60_000/);
  assert.match(source, /COALESCE\(a\.remind_at, a\.due_at, a\.starts_at\) > \$2::timestamptz/);
});

test("service worker accepts only a UUID calendar deep-link and falls back safely", () => {
  const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(source, /function safePushHref/);
  assert.match(source, /activity/);
  assert.match(source, /[0-9a-f].*\{8\}/i);
  assert.match(source, /return "\/calendar"/);
});
