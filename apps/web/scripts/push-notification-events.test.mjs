import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadEvents({ sales = [], recipients = [], reminders = [], canCollect = () => true } = {}) {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "@/lib/collections": { listSalesToCollect: async () => sales },
    "@/lib/db": {
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1 }] }) }),
      queryWithCompanyContext: async (_companyId, sql) => ({ rows: /FROM push_subscriptions/i.test(sql) ? recipients : reminders }),
    },
    "@/lib/route-auth": { sessionCanReadCollections: async (session) => canCollect(session) },
    "@/lib/timezone": { BUSINESS_TIME_ZONE: "America/Argentina/Buenos_Aires", localDateIso: (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(date) },
  };
  Function("require", "module", "exports", compiled)((specifier) => aliases[specifier] ?? require(specifier), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const recipients = [
  { user_id: "00000000-0000-4000-8000-000000000001", username: "augusto", email: "a@example.com", display_name: "Augusto", role: "administrador", collections_enabled: true, calendar_enabled: true },
  { user_id: "00000000-0000-4000-8000-000000000002", username: "operador", email: "o@example.com", display_name: "Operador", role: "operador", collections_enabled: true, calendar_enabled: true },
];

test("collection summaries dispatch only in the 09:00 Argentina window and only to authorized users", async () => {
  const events = loadEvents({
    recipients,
    sales: [{ dueDate: "2026-12-02", overdue: false, overdueDays: 0 }],
    canCollect: (session) => session.role === "administrador",
  });

  assert.equal(events.isCollectionDispatchWindow(new Date("2026-12-02T12:03:00Z")), true);
  assert.equal(events.isCollectionDispatchWindow(new Date("2026-12-02T12:06:00Z")), false);
  const due = await events.listDuePushEvents(new Date("2026-12-02T12:03:00Z"));

  assert.deepEqual(due, [{
    eventKey: "collections:2026-12-02",
    companyId: 1,
    userId: recipients[0].user_id,
    category: "collections",
    title: "Cobros pendientes",
    body: "Tenés cobranzas para revisar hoy en Starlim.",
    href: "/payments/accounts",
  }]);
});

test("calendar reminders dispatch in the current five-minute window to their assigned user", async () => {
  const events = loadEvents({
    recipients,
    reminders: [
      { source: "assigned", id: "41", recipient_username: "operador", scheduled_at: "2026-12-02T12:02:00.000Z" },
      { source: "personal", id: "42", recipient_username: "otro", scheduled_at: "2026-12-02T12:03:00.000Z" },
      { source: "assigned", id: "43", recipient_username: "operador", scheduled_at: "2026-12-02T11:58:59.000Z" },
      { source: "personal", id: "44", recipient_username: "augusto", scheduled_at: null, recurrence_type: "diaria", recurrence_time: "09:02", recurrence_active: true },
      { source: "personal", id: "45", recipient_username: "", scheduled_at: "2026-12-02T12:04:00.000Z" },
    ],
  });

  const due = await events.listDuePushEvents(new Date("2026-12-02T12:05:00.000Z"));

  assert.deepEqual(due, [
    {
      eventKey: "calendar:assigned:41:2026-12-02T12:02:00.000Z",
      companyId: 1,
      userId: recipients[1].user_id,
      category: "calendar",
      title: "Recordatorio de calendario",
      body: "Tenés un recordatorio para revisar en Starlim.",
      href: "/calendar",
    },
    {
      eventKey: "calendar:personal:44:2026-12-02T09:02",
      companyId: 1,
      userId: recipients[0].user_id,
      category: "calendar",
      title: "Recordatorio de calendario",
      body: "Tenés un recordatorio para revisar en Starlim.",
      href: "/calendar",
    },
  ]);
  assert.equal(JSON.stringify(due).includes("cliente"), false);
});

test("outside the collection window and without due reminders nothing is sent", async () => {
  const events = loadEvents({ recipients, sales: [{ dueDate: "2026-12-02", overdue: false, overdueDays: 0 }] });
  assert.deepEqual(await events.listDuePushEvents(new Date("2026-12-02T14:00:00Z")), []);
});
