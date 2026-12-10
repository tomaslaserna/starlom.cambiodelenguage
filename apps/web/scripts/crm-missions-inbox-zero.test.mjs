import assert from "node:assert/strict";
import test from "node:test";
import * as crmMissions from "../src/lib/crm-missions.ts";

const { buildCrmMissions } = crmMissions;

const mission = (id, overrides = {}) => ({
  id,
  kind: "presupuesto",
  lane: "presupuestos",
  urgency: "proximo",
  score: 1,
  title: id,
  reason: "razón",
  detail: "detalle",
  href: "/",
  actionLabel: "Abrir",
  entityId: id,
  ...overrides,
});

test("cada bandeja inbox cero deriva exactamente las misiones que explican su contador", () => {
  const missions = [
    mission("lead", { kind: "lead", urgency: "ahora" }),
    mission("quote", { kind: "presupuesto", urgency: "hoy" }),
    mission("list", { kind: "lista", urgency: "hoy" }),
    mission("contact", { kind: "cliente", lane: "recompra", urgency: "hoy", sourceBucket: "contactar" }),
    mission("risk", { kind: "cliente", lane: "recompra", urgency: "hoy", sourceBucket: "riesgo" }),
    mission("lost", { kind: "cliente", lane: "reactivacion", urgency: "ahora", sourceBucket: "perdido" }),
  ];

  assert.equal(typeof crmMissions.missionsForInbox, "function", "falta missionsForInbox");
  assert.deepEqual(crmMissions.missionsForInbox(missions, "urgent").map((item) => item.id), ["lead", "lost"]);
  assert.deepEqual(crmMissions.missionsForInbox(missions, "recontacts").map((item) => item.id), ["lead", "list", "contact", "risk", "lost"]);
  assert.deepEqual(crmMissions.missionsForInbox(missions, "quotes").map((item) => item.id), ["quote"]);
  assert.deepEqual(crmMissions.missionsForInbox(missions, "portfolio").map((item) => item.id), ["risk", "lost"]);
});

test("las misiones de cliente conservan el bucket que explica riesgo, pérdida o recompra", () => {
  const customer = (customerId, customerName) => ({ customerId, customerName, phone: "", zona: "Córdoba", relation: "propio", daysSinceLastPurchase: 30, averageDays: 20, expectedNextPurchase: "2026-12-01", lastPurchase: "2026-11-01" });
  const missions = buildCrmMissions({
    clients: {
      groups: {
        al_dia: [], sin_historial: [],
        contactar: [customer("11111111-1111-4111-8111-111111111111", "Contacto")],
        riesgo: [customer("22222222-2222-4222-8222-222222222222", "Riesgo")],
        perdido: [customer("33333333-3333-4333-8333-333333333333", "Perdido")],
      },
      counts: { contactar: 1, riesgo: 1, perdido: 1 },
      zonas: ["Córdoba"],
    },
    leads: [],
    quotes: { vigentes: [], por_vencer: [], vencidos: [], aceptados: [] },
    today: "2026-12-10",
  });

  assert.deepEqual(Object.fromEntries(missions.map((item) => [item.title, item.sourceBucket])), {
    "Recuperar a Perdido": "perdido",
    "Recontactar a Riesgo": "riesgo",
    "Recontactar a Contacto": "contactar",
  });
});
