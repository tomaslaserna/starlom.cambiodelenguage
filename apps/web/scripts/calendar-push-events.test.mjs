import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const activityId = "11111111-1111-4111-8111-111111111111";
const assigneeId = "00000000-0000-4000-8000-000000000002";

function loadEvents({ recipients = [], activities = [], signals = [], queries = [] } = {}) {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "@/lib/administration-calendar-signals": { listAdministrationPushSignals: async () => signals },
    "@/lib/collections": { listSalesToCollect: async () => [] },
    "@/lib/customer-follow-up": { getCustomerFollowUp: async () => ({ groups: {} }) },
    "@/lib/db": {
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1, name: "Starlim" }] }) }),
      queryWithCompanyContext: async (_companyId, sql) => {
        queries.push(sql);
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

test("ordinary five-minute runs only query the calendar for each company", async () => {
  const queries = [];
  const events = loadEvents({ queries, recipients: [{ user_id: assigneeId }] });
  await events.listDuePushEvents(new Date("2026-12-02T12:05:00Z"));
  assert.equal(queries.length, 1);
  assert.match(queries[0], /FROM calendar_activities/);
});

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

test("service worker confirms a notification only after it is shown on the device", async () => {
  const script = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const handlers = {};
  const calls = [];
  const fakeSelf = {
    location: { origin: "https://starlim.vercel.app" },
    addEventListener(type, handler) { handlers[type] = handler; },
    registration: { showNotification: async () => { calls.push({ type: "shown" }); } },
    clients: { claim: async () => undefined },
  };
  Function("self", "caches", "fetch", script)(fakeSelf, { keys: async () => [] }, async (url, init) => {
    calls.push({ type: "fetch", url, init });
    return { ok: true };
  });
  let completion;
  handlers.push({
    data: { json: () => ({
      eventKey: "calendar:task:2026-12-16T21:45:00Z",
      title: "Recordatorio de calendario",
      body: "Reunión contador",
      href: "/calendar",
      category: "calendar",
      deliveryId: "11111111-1111-4111-8111-111111111111",
      receiptToken: "1.signed-receipt-token",
    }) },
    waitUntil(promise) { completion = promise; },
  });
  await completion;

  assert.deepEqual(calls.map((call) => call.type), ["shown", "fetch"]);
  assert.equal(calls[1].url, "/api/push/receipts");
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    deliveryId: "11111111-1111-4111-8111-111111111111",
    receiptToken: "1.signed-receipt-token",
  });
});

test("the daily dispatch includes Administration once per recipient alongside personal reminders", async () => {
  const signal = { eventKey: "administration:1:echeq:91:due:2026-12-02", companyId: 1, userId: assigneeId,
    category: "calendar", title: "E-cheq", body: "Vence hoy", href: "/administration/treasury?echeq=91#echeq-91" };
  const events = loadEvents({
    recipients: [{ user_id: assigneeId, calendar_enabled: true, role: "operador" }],
    activities: [{ id: activityId, recipient_user_id: assigneeId, scheduled_at: "2026-12-02T12:02:00Z", title: "Stock" }],
    signals: [signal, signal, { ...signal, userId: activityId }],
  });
  const due = await events.listDuePushEvents(new Date("2026-12-02T12:04:00Z"));
  assert.deepEqual(due.filter(event => event.eventKey === signal.eventKey), [signal, { ...signal, userId: activityId }]);
  assert.equal(due.length, 3);
  assert.equal((await events.listDuePushEvents(new Date("2026-12-02T12:05:00Z"))).length, 1);
});

test("service worker admits only exact internal Administration targets with valid identifiers", () => {
  const script = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const safe = Function("self", script + "\nreturn safePushHref;")({
    addEventListener() {}, location: { origin: "https://erp.example" },
  });
  const contract = "/administration/contracts?contract=" + activityId;
  const salary = "/administration/obligations#obligation-" + assigneeId;
  const cheque = "/administration/treasury?echeq=91#echeq-91";
  const generic = "/administration/treasury#echeqs";
  for (const href of [contract, salary, cheque, generic]) assert.equal(safe(href), href);
  for (const href of ["//other.example" + generic, "https://other.example" + generic,
    generic + "-91", generic + "?echeq=91", "/administration/treasury?echeq=91#echeqs"]) {
    assert.equal(safe(href), "/", href);
  }
  for (const href of ["https://other.example" + contract, "//other.example" + salary, cheque + "1",
    contract + "&extra=1", "/administration/contracts?contract=oops", "/administration/obligations#obligation-x",
    "/administration/treasury?echeq=-1#echeq--1", "/administration/treasury?echeq=91&echeq=92#echeq-91"]) {
    assert.equal(safe(href), "/", href);
  }
});
