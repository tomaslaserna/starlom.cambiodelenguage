import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadEvents({ sales = [], recipients = [], reminders = [], customerFollowUp = { groups: {} }, customerOwners = [], quotes = [], missionFollowups = [], leads = [], priceLists = [] } = {}) {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "@/lib/administration-calendar-signals": { listAdministrationPushSignals: async () => [] },
    "@/lib/collections": { listSalesToCollect: async () => sales },
    "@/lib/customer-follow-up": { getCustomerFollowUp: async () => customerFollowUp },
    "@/lib/db": {
      getDbPool: () => ({ query: async () => ({ rows: [{ id: 1, name: "Starlim" }] }) }),
      queryWithCompanyContext: async (_companyId, sql) => {
        if (/push_subscriptions/i.test(sql)) return { rows: recipients };
        if (/FROM calendar_activities/i.test(sql)) return { rows: reminders };
        if (/sales_mission_completions/i.test(sql)) return { rows: missionFollowups };
        if (/FROM clients c/i.test(sql)) return { rows: customerOwners };
        if (/FROM quotes q/i.test(sql)) return { rows: quotes };
        if (/FROM crm_leads l/i.test(sql)) return { rows: leads };
        if (/FROM price_list_shares p/i.test(sql)) return { rows: priceLists };
        return { rows: [] };
      },
    },
    "@/lib/route-auth": { sessionCanReadCollections: async () => true },
    "@/lib/timezone": { BUSINESS_TIME_ZONE: "America/Argentina/Buenos_Aires", localDateIso: (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(date) },
  };
  Function("require", "module", "exports", compiled)((specifier) => aliases[specifier] ?? require(specifier), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const augusto = { user_id: "00000000-0000-4000-8000-000000000001", username: "augusto", email: "a@example.com", display_name: "Augusto Finocchietti", role: "administrador", can_read_collections: true, collections_enabled: true, sales_enabled: true, calendar_enabled: true };
const matias = { user_id: "00000000-0000-4000-8000-000000000002", username: "matias", email: "m@example.com", display_name: "Matias Ferrer", role: "operador", can_read_collections: true, collections_enabled: true, sales_enabled: true, calendar_enabled: true };
const francisco = { user_id: "00000000-0000-4000-8000-000000000003", username: "fran", email: "f@example.com", display_name: "Francisco Valdes", role: "operador", can_read_collections: true, collections_enabled: true, sales_enabled: true, calendar_enabled: true };
const recipients = [augusto, matias, francisco];

test("recipient authorization query groups every correlated tenant key", () => {
  const source = readFileSync(new URL("../src/lib/push-notification-events.ts", import.meta.url), "utf8");
  assert.match(source, /GROUP BY p\.id, p\.username, p\.email, p\.full_name, ue\.empresa_id, ue\.role, p\.role/);
});

test("collection push is sent only on the due date and only to the commercial seller", async () => {
  const events = loadEvents({ recipients, sales: [
    { id: "sale-today", dueDate: "2026-12-09", overdue: false, overdueDays: 0, customerName: "La Cascada", receiptNumber: 267, sellerName: "FRAN", assignedSellerId: matias.user_id },
    { id: "sale-old", dueDate: "2026-12-04", overdue: true, overdueDays: 5, customerName: "Cliente viejo", receiptNumber: 111, sellerName: "Matias Ferrer", assignedSellerId: matias.user_id },
  ] });
  assert.equal(events.isDailyCommercialDispatchWindow(new Date("2026-12-09T12:03:00Z")), true);
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.deepEqual(due, [{ eventKey: "collections:sale-today:due:2026-12-09", companyId: 1, userId: francisco.user_id, category: "collections", title: "Cobrar a La Cascada hoy", body: "Hoy vence una venta de La Cascada. Recordá gestionar el cobro.", href: "/payments/accounts" }]);
  assert.equal(JSON.stringify(due).includes("267"), false);
  assert.equal(JSON.stringify(due).includes("sale-old"), false);
});

test("collection ownership falls back to assigned seller and then administrators", async () => {
  const events = loadEvents({ recipients, sales: [
    { id: "sale-assigned", dueDate: "2026-12-09", customerName: "Pinar Eventos", receiptNumber: 1, sellerName: "Sin coincidencia", assignedSellerId: matias.user_id },
    { id: "sale-unassigned", dueDate: "2026-12-09", customerName: "Cliente sin vendedor", receiptNumber: 2, sellerName: "", assignedSellerId: null },
  ] });
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.deepEqual(due.map((event) => [event.eventKey, event.userId]), [["collections:sale-assigned:due:2026-12-09", matias.user_id], ["collections:sale-unassigned:due:2026-12-09", augusto.user_id]]);
});

test("collection push falls back to an authorized administrator when the seller cannot read collections", async () => {
  const restrictedMatias = { ...matias, can_read_collections: false };
  const events = loadEvents({ recipients: [augusto, restrictedMatias], sales: [
    { id: "sale-restricted", dueDate: "2026-12-09", customerName: "Cliente privado", sellerName: "Matias Ferrer", assignedSellerId: matias.user_id },
  ] });
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.deepEqual(due.map((event) => event.userId), [augusto.user_id]);
});

test("inactive or out-of-portfolio customers do not create repurchase pushes", async () => {
  const events = loadEvents({
    recipients,
    customerFollowUp: { groups: { contactar: [{ customerId: "inactive-client", customerName: "Cliente inactivo", expectedNextPurchase: "2026-12-09" }] } },
    customerOwners: [],
  });
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.equal(due.some((event) => event.eventKey.includes("inactive-client")), false);
});

test("a reassigned lead notifies only its current owner", async () => {
  const events = loadEvents({
    recipients,
    missionFollowups: [{ mission_key: "lead-lead-1", mission_kind: "lead", entity_id: "lead-1", seller_id: francisco.user_id, recipient_name: "Nuevo Hotel" }],
    leads: [{ id: "lead-1", recipient_name: "Nuevo Hotel", assigned_seller: "Matias Ferrer" }],
  });
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.deepEqual(due.filter((event) => event.eventKey === "sales:lead:lead-1:2026-12-09").map((event) => event.userId), [matias.user_id]);
});

test("daily sales signals cover repurchase, quote expiry and dated followups for their owner", async () => {
  const events = loadEvents({
    recipients,
    customerFollowUp: { groups: { contactar: [{ customerId: "client-1", customerName: "Hotel Centro", expectedNextPurchase: "2026-12-09" }], riesgo: [{ customerId: "client-late", customerName: "Atrasado", expectedNextPurchase: "2026-12-08" }] } },
    customerOwners: [{ client_id: "client-1", assigned_seller_id: matias.user_id, assigned_seller: "Matias Ferrer" }],
    quotes: [{ id: "quote-1", client_name: "Espacio O2", seller_id: francisco.user_id }],
    missionFollowups: [{ mission_key: "client-client-2", mission_kind: "cliente", entity_id: "client-2", seller_id: francisco.user_id, recipient_name: "La Criolla" }],
    leads: [{ id: "lead-1", recipient_name: "Nuevo Hotel", assigned_seller: "Matias Ferrer" }],
    priceLists: [{ id: "list-1", recipient_name: "Bar Norte", seller_id: francisco.user_id }],
  });
  const due = await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z"));
  assert.deepEqual(due.filter((event) => event.category === "sales"), [
    { eventKey: "sales:repurchase:client-1:2026-12-09", companyId: 1, userId: matias.user_id, category: "sales", title: "Recompra de Hotel Centro", body: "Hoy Hotel Centro debería volver a pedir. Contactalo para anticipar la compra.", href: "/sales-engine" },
    { eventKey: "sales:quote:quote-1:2026-12-09", companyId: 1, userId: francisco.user_id, category: "sales", title: "Presupuesto de Espacio O2", body: "Hoy vence el presupuesto de Espacio O2. Es una oportunidad de cierre.", href: "/crm/presupuestos" },
    { eventKey: "sales:client:client-2:2026-12-09", companyId: 1, userId: francisco.user_id, category: "sales", title: "Recontactar a La Criolla", body: "Hoy tenés programado recontactar a La Criolla.", href: "/sales-engine" },
    { eventKey: "sales:lead:lead-1:2026-12-09", companyId: 1, userId: matias.user_id, category: "sales", title: "Recontactar a Nuevo Hotel", body: "Hoy tenés programado recontactar a Nuevo Hotel.", href: "/sales-engine" },
    { eventKey: "sales:price-list:list-1:2026-12-09", companyId: 1, userId: francisco.user_id, category: "sales", title: "Recontactar a Bar Norte", body: "Hoy corresponde dar seguimiento a la lista enviada a Bar Norte.", href: "/sales-engine" },
  ]);
});

test("daily business date is evaluated in the Buenos Aires dispatch window", async () => {
  const events = loadEvents({ recipients, sales: [{ id: "sale-midnight", dueDate: "2026-12-09", customerName: "Cliente", receiptNumber: 1, sellerName: "Matias Ferrer", assignedSellerId: null }] });
  assert.deepEqual(await events.listDuePushEvents(new Date("2026-12-09T12:03:00Z")), [{ eventKey: "collections:sale-midnight:due:2026-12-09", companyId: 1, userId: matias.user_id, category: "collections", title: "Cobrar a Cliente hoy", body: "Hoy vence una venta de Cliente. Recordá gestionar el cobro.", href: "/payments/accounts" }]);
});

test("outside the daily window and without due reminders nothing is sent", async () => {
  const events = loadEvents({ recipients, sales: [{ id: "sale", dueDate: "2026-12-09", customerName: "Cliente", sellerName: "Matias Ferrer" }] });
  assert.deepEqual(await events.listDuePushEvents(new Date("2026-12-09T14:00:00Z")), []);
});
