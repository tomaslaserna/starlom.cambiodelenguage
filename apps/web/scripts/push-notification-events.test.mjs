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
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1, name: "Starlim" }] }) }),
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

test("each sale generates its own collection notification with customer and remittance", async () => {
  const events = loadEvents({
    recipients,
    sales: [
      { id: "sale-346", dueDate: "2026-12-02", overdue: false, overdueDays: 0, customerName: "Café Rauss", receiptNumber: 346 },
      { id: "sale-351", dueDate: "2026-12-02", overdue: false, overdueDays: 0, customerName: "La Minutería", receiptNumber: 351 },
    ],
    canCollect: (session) => session.role === "administrador",
  });

  assert.equal(events.isCollectionDispatchWindow(new Date("2026-12-02T12:03:00Z")), true);
  assert.equal(events.isCollectionDispatchWindow(new Date("2026-12-02T12:06:00Z")), false);
  const due = await events.listDuePushEvents(new Date("2026-12-02T12:03:00Z"));

  assert.deepEqual(due, [
    {
      eventKey: "collections:sale-346:overdue:0",
      companyId: 1,
      userId: recipients[0].user_id,
      category: "collections",
      title: "Cobro vencido · Café Rauss",
      body: "Venció hoy el remito #0346.",
      href: "/payments/accounts",
    },
    {
      eventKey: "collections:sale-351:overdue:0",
      companyId: 1,
      userId: recipients[0].user_id,
      category: "collections",
      title: "Cobro vencido · La Minutería",
      body: "Venció hoy el remito #0351.",
      href: "/payments/accounts",
    },
  ]);
});

test("an unpaid remittance repeats only every five overdue days", async () => {
  const baseSale = {
    id: "sale-346",
    dueDate: "2026-12-02",
    overdue: true,
    customerName: "Café Rauss",
    receiptNumber: 346,
  };
  const fiveDays = loadEvents({ recipients: [recipients[0]], sales: [{ ...baseSale, overdueDays: 5 }] });
  const sixDays = loadEvents({ recipients: [recipients[0]], sales: [{ ...baseSale, overdueDays: 6 }] });

  assert.deepEqual(await fiveDays.listDuePushEvents(new Date("2026-12-07T12:03:00Z")), [{
    eventKey: "collections:sale-346:overdue:5",
    companyId: 1,
    userId: recipients[0].user_id,
    category: "collections",
    title: "Cobro vencido · Café Rauss",
    body: "El remito #0346 lleva 5 días vencido.",
    href: "/payments/accounts",
  }]);
  assert.deepEqual(await sixDays.listDuePushEvents(new Date("2026-12-08T12:03:00Z")), []);
});

test("calendar reminders dispatch in the current five-minute window to their assigned user", async () => {
  const assignedActivityId = "11111111-1111-4111-8111-111111111111";
  const events = loadEvents({
    recipients,
    reminders: [
      { id: assignedActivityId, recipient_user_id: recipients[1].user_id, scheduled_at: "2026-12-02T12:02:00.000Z", title: "Llamar al proveedor" },
    ],
  });

  const due = await events.listDuePushEvents(new Date("2026-12-02T12:05:00.000Z"));

  assert.deepEqual(due, [
    {
      eventKey: `calendar:${assignedActivityId}:2026-12-02T12:02:00.000Z`,
      companyId: 1,
      userId: recipients[1].user_id,
      category: "calendar",
      title: "Recordatorio de calendario",
      body: "Llamar al proveedor",
      href: `/calendar?activity=${assignedActivityId}`,
    },
  ]);
  assert.equal(JSON.stringify(due).includes("cliente"), false);
});

test("outside the collection window and without due reminders nothing is sent", async () => {
  const events = loadEvents({ recipients, sales: [{ id: "sale-346", dueDate: "2026-12-02", overdue: false, overdueDays: 0, customerName: "Café Rauss", receiptNumber: 346 }] });
  assert.deepEqual(await events.listDuePushEvents(new Date("2026-12-02T14:00:00Z")), []);
});
