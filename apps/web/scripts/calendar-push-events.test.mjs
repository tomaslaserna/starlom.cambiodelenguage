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
    "@/lib/db": {
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1, name: "Starlim" }] }) }),
      queryWithCompanyContext: async (_companyId, sql) => ({ rows: /FROM push_subscriptions/i.test(sql) ? recipients : activities }),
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
    activities: [{ id: activityId, recipient_user_id: assigneeId, scheduled_at: "2026-12-02T12:02:00.000Z" }],
  });

  const due = await events.listDuePushEvents(new Date("2026-12-02T12:05:00.000Z"));

  assert.deepEqual(due, [{
    eventKey: `calendar:${activityId}:2026-12-02T12:02:00.000Z`,
    companyId: 1,
    userId: assigneeId,
    category: "calendar",
    title: "Recordatorio de calendario",
    body: "Tenés un recordatorio para revisar en Starlim.",
    href: `/calendar?activity=${activityId}`,
  }]);
  assert.equal(JSON.stringify(due).includes("cliente"), false);
});

test("calendar push SQL excludes closed, unassigned and cross-company activities", () => {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  assert.match(source, /FROM calendar_activities/i);
  assert.doesNotMatch(source, /FROM recordatorios|FROM tareas_asignadas/i);
  assert.match(source, /workflow_status IN \('planned',\s*'in_progress',\s*'waiting'\)/i);
  assert.match(source, /assignee_profile_id IS NOT NULL/i);
  assert.match(source, /ue\.empresa_id = a\.empresa_id/i);
});

test("service worker accepts only a UUID calendar deep-link and falls back safely", () => {
  const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(source, /function safePushHref/);
  assert.match(source, /activity/);
  assert.match(source, /[0-9a-f].*\{8\}/i);
  assert.match(source, /return "\/calendar"/);
});
