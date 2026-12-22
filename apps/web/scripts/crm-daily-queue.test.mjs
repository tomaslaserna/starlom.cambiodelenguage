import assert from "node:assert/strict";
import test from "node:test";
import * as crmMissions from "../src/lib/crm-missions.ts";

const emptyClients = {
  groups: { al_dia: [], contactar: [], riesgo: [], perdido: [], sin_historial: [] },
  counts: {},
  zonas: [],
};

const quote = (overrides = {}) => ({
  id: "quote-1",
  clientId: "11111111-1111-4111-8111-111111111111",
  quoteNumber: "P-0001",
  clientName: "Cliente",
  total: 100_000,
  issueDate: "2026-12-01",
  expirationDate: "2026-12-18",
  daysRemaining: -1,
  status: "pendiente",
  approvedThisMonth: false,
  ...overrides,
});

const mission = (id, score, accountKey) => ({
  id,
  kind: "presupuesto",
  lane: "presupuestos",
  urgency: "hoy",
  score,
  title: id,
  reason: "Pendiente",
  detail: "$ 100.000",
  href: "/",
  actionLabel: "Abrir",
  entityId: id,
  accountKey,
});

test("la agenda diaria limita el trabajo y muestra una sola acción principal por cliente", () => {
  assert.equal(typeof crmMissions.splitDailyMissionQueue, "function", "falta splitDailyMissionQueue");
  const missions = [
    mission("quote-a-1", 100, "customer:a"),
    mission("quote-a-2", 95, "customer:a"),
    mission("quote-b", 90, "customer:b"),
    mission("quote-c", 80, "customer:c"),
    mission("quote-d", 70, "customer:d"),
  ];

  const queue = crmMissions.splitDailyMissionQueue(missions, 3);

  assert.deepEqual(queue.today.map((item) => item.id), ["quote-a-1", "quote-b", "quote-c"]);
  assert.equal(queue.today[0].relatedCount, 2);
  assert.deepEqual(queue.backlog.map((item) => item.id), ["quote-a-2", "quote-d"]);
});

test("un presupuesto recién vencido tiene prioridad sobre uno abandonado hace dos meses", () => {
  const missions = crmMissions.buildCrmMissions({
    clients: emptyClients,
    leads: [],
    quotes: {
      vigentes: [],
      por_vencer: [],
      aceptados: [],
      vencidos: [
        quote({ id: "recent", quoteNumber: "P-0100", daysRemaining: -1, expirationDate: "2026-12-18" }),
        quote({ id: "stale", quoteNumber: "P-0002", daysRemaining: -60, expirationDate: "2026-10-20" }),
      ],
    },
    today: "2026-12-19",
  });

  const recent = missions.find((item) => item.id === "quote-recent");
  const stale = missions.find((item) => item.id === "quote-stale");
  assert.ok(recent && stale);
  assert.ok(recent.score > stale.score);
  assert.equal(recent.urgency, "ahora");
  assert.equal(stale.urgency, "proximo");
  assert.match(stale.title, /Resolver presupuesto/i);
});

test("prospectos y listas enviadas quedan separados de los presupuestos", () => {
  const missions = crmMissions.buildCrmMissions({
    clients: emptyClients,
    leads: [{
      id: "lead-1", name: "Hotel", phone: "", email: "", locality: "", source: "Web",
      stage: "nuevo", nextFollowup: "2026-12-19", notes: "", assignedSeller: "Fran",
      convertedClientId: null, createdAt: "2026-12-01", businessSegment: "", contactedToday: false,
      lastContactAt: null,
    }],
    quotes: { vigentes: [], por_vencer: [], vencidos: [], aceptados: [] },
    priceListSignals: [{
      id: "share-1", customerId: null, priceListId: 1, priceListName: "Lista 1",
      recipientType: "prospecto", recipientName: "Hotel", recipientPhone: "", purpose: "Consulta",
      followUpOn: "2026-12-19", sharedAt: "2026-12-12T12:00:00Z",
    }],
    today: "2026-12-19",
  });

  assert.deepEqual(new Set(missions.map((item) => item.lane)), new Set(["seguimientos"]));
  assert.equal(crmMissions.normalizeCrmMissionLane("seguimientos"), "seguimientos");
});
