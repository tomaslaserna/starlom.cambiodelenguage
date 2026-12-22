import type { CrmClientsResult } from "@/lib/crm";
import type { LeadFollowupAgendaItem } from "@/lib/leads";
import type { VendorQuote, QuoteBucket } from "@/lib/crm-quotes";
import type { PriceListFollowupSignal } from "@/lib/price-list-followups";
import type { SalesMissionStateMap } from "@/lib/sales-missions";

export type CrmMissionKind = "lead" | "cliente" | "presupuesto" | "lista";
export type CrmMissionUrgency = "ahora" | "hoy" | "proximo";
export type CrmMissionLane = "presupuestos" | "seguimientos" | "recompra" | "reactivacion";
export type SalesInboxKey = "urgent" | "recontacts" | "quotes" | "portfolio";

export function normalizeCrmMissionLane(value: unknown): CrmMissionLane {
  return value === "seguimientos" || value === "recompra" || value === "reactivacion" ? value : "presupuestos";
}

export const SALES_ENGINE_ROLLOUT_DATE = "2026-10-15";

// A scheduled follow-up can bring an archived quote back into the pipeline.
// The agenda separately checks when that follow-up is due.
export function eligibleExpiredQuote(expiration: string | null, resumed: boolean) {
  return Boolean(expiration && expiration >= SALES_ENGINE_ROLLOUT_DATE) || resumed;
}

function missionToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export type CrmMission = {
  id: string;
  kind: CrmMissionKind;
  lane: CrmMissionLane;
  urgency: CrmMissionUrgency;
  score: number;
  title: string;
  reason: string;
  detail: string;
  href: string;
  actionLabel: string;
  entityId: string;
  customerId?: string;
  phone?: string;
  priceListSignalId?: string;
  completedBefore?: boolean;
  accountKey?: string;
  relatedCount?: number;
  sourceBucket?: "perdido" | "riesgo" | "contactar";
};

export function splitDailyMissionQueue(missions: CrmMission[], limit = 12) {
  const sorted = [...missions].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const accountCounts = new Map<string, number>();
  for (const mission of sorted) {
    const key = mission.accountKey || mission.customerId || mission.id;
    accountCounts.set(key, (accountCounts.get(key) ?? 0) + 1);
  }

  const selectedAccounts = new Set<string>();
  const today: CrmMission[] = [];
  const backlog: CrmMission[] = [];
  for (const mission of sorted) {
    const key = mission.accountKey || mission.customerId || mission.id;
    if (today.length < limit && !selectedAccounts.has(key)) {
      selectedAccounts.add(key);
      today.push({ ...mission, relatedCount: accountCounts.get(key) ?? 1 });
    } else {
      backlog.push(mission);
    }
  }
  return { today, backlog };
}

export function missionsForLane(missions: CrmMission[], lane: CrmMissionLane) {
  return missions.filter((mission) => mission.lane === lane);
}

export function missionsForInbox(missions: CrmMission[], inbox: SalesInboxKey) {
  if (inbox === "urgent") return missions.filter((mission) => mission.urgency === "ahora");
  if (inbox === "recontacts") return missions.filter((mission) => mission.kind === "lead" || mission.kind === "cliente" || mission.kind === "lista");
  if (inbox === "quotes") return missions.filter((mission) => mission.kind === "presupuesto");
  return missions.filter((mission) => mission.kind === "cliente" && (mission.sourceBucket === "riesgo" || mission.sourceBucket === "perdido"));
}

type MissionInput = {
  clients: CrmClientsResult;
  leads: LeadFollowupAgendaItem[];
  quotes: Record<QuoteBucket, VendorQuote[]>;
  priceListSignals?: PriceListFollowupSignal[];
  missionStates?: SalesMissionStateMap;
  today?: string;
};

function whatsappPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return undefined;
  return digits.startsWith("54") ? digits : `54${digits}`;
}

function prospectIdentity(quote: VendorQuote) {
  const normalized = quote.clientName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim()
    .replace(/\s+/g, " ");
  return normalized || quote.id;
}

function normalizedIdentity(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .trim()
    .replace(/\s+/g, " ");
}

function missionAccountKey(customerId: string | null | undefined, name: string, fallback: string) {
  if (customerId) return `customer:${customerId}`;
  const identity = normalizedIdentity(name);
  return identity ? `name:${identity}` : fallback;
}

function expiredQuotePriority(daysRemaining: number) {
  const age = Math.abs(daysRemaining);
  if (age <= 3) return { urgency: "ahora" as const, score: 95 - age, title: "Resolver presupuesto" };
  if (age <= 14) return { urgency: "hoy" as const, score: 86 - age / 3, title: "Resolver presupuesto" };
  return { urgency: "proximo" as const, score: Math.max(45, 70 - age / 2), title: "Resolver presupuesto" };
}

function latestProspectQuotes(
  quotes: Record<QuoteBucket, VendorQuote[]>,
  missionStates: SalesMissionStateMap,
) {
  const latest = new Map<string, VendorQuote>();
  for (const quote of [...quotes.vigentes, ...quotes.por_vencer, ...quotes.vencidos]) {
    if (quote.clientId) continue;
    const state = missionStates[`quote-${quote.id}`];
    if ((quote.daysRemaining ?? 0) < 0 && quote.expirationDate && !eligibleExpiredQuote(quote.expirationDate, Boolean(state))) continue;
    const key = prospectIdentity(quote);
    const current = latest.get(key);
    const quoteCreatedAt = quote.createdAt ?? quote.issueDate ?? "";
    const currentCreatedAt = current?.createdAt ?? current?.issueDate ?? "";
    if (!current || quoteCreatedAt > currentCreatedAt || (quoteCreatedAt === currentCreatedAt && quote.id > current.id)) {
      latest.set(key, quote);
    }
  }
  return [...latest.values()];
}

export function buildCrmMissions({ clients, leads, quotes, priceListSignals = [], missionStates = {}, today = missionToday() }: MissionInput): CrmMission[] {
  const missions: CrmMission[] = [];

  for (const lead of leads.filter((item) => !item.contactedToday)) {
    missions.push({
      id: `lead-${lead.id}`,
      kind: "lead",
      lane: "seguimientos",
      urgency: "ahora",
      score: lead.nextFollowup ? 100 : 92,
      title: `Contactar a ${lead.name}`,
      reason: lead.nextFollowup ? "El recontacto está vencido o toca hoy" : "Lead activo sin próximo paso definido",
      detail: [lead.stage, lead.locality, lead.source].filter(Boolean).join(" · ") || "Lead comercial",
      href: `/crm/leads?lead=${lead.id}`,
      actionLabel: "Abrir lead",
      entityId: lead.id,
      accountKey: missionAccountKey(lead.convertedClientId, lead.name, `lead:${lead.id}`),
      phone: whatsappPhone(lead.phone),
    });
  }

  for (const quote of latestProspectQuotes(quotes, missionStates)) {
    const daysRemaining = quote.daysRemaining ?? 0;
    const expired = daysRemaining < 0;
    const expiring = !expired && daysRemaining <= 3;
    const expiredPriority = expired ? expiredQuotePriority(daysRemaining) : null;
    missions.push({
      id: `quote-${quote.id}`,
      kind: "presupuesto",
      lane: "presupuestos",
      urgency: expiredPriority?.urgency ?? (expiring ? "hoy" : "proximo"),
      score: expiredPriority?.score ?? (expiring ? 90 - Math.max(0, daysRemaining) : 74),
      title: expired ? `${expiredPriority?.title} ${quote.quoteNumber}` : `Dar seguimiento a ${quote.quoteNumber}`,
      reason: expired
        ? `Venció hace ${Math.abs(daysRemaining)} ${Math.abs(daysRemaining) === 1 ? "día" : "días"}`
        : expiring
          ? (daysRemaining === 0 ? "El presupuesto vence hoy" : `Vence en ${daysRemaining} días`)
          : "Prospecto presupuestado sin próximo contacto definido",
      detail: `${quote.clientName || "Prospecto sin identificar"} · ${new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(quote.total)}`,
      href: `/crm/presupuestos?q=${encodeURIComponent(quote.quoteNumber)}`,
      actionLabel: expired ? "Revisar presupuesto" : "Ver oportunidad",
      entityId: quote.id,
      accountKey: missionAccountKey(quote.clientId, quote.clientName, `quote:${quote.id}`),
    });
  }

  for (const quote of quotes.vencidos.filter((item) => {
    if (!item.clientId) return false;
    const state = missionStates[`quote-${item.id}`];
    return eligibleExpiredQuote(item.expirationDate, Boolean(state && !state.purchaseAfterCompletion));
  })) {
    const priority = expiredQuotePriority(quote.daysRemaining ?? 0);
    missions.push({
      id: `quote-${quote.id}`,
      kind: "presupuesto",
      lane: "presupuestos",
      urgency: priority.urgency,
      score: priority.score,
      title: `${priority.title} ${quote.quoteNumber}`,
      reason: `Venció hace ${Math.abs(quote.daysRemaining ?? 0)} ${Math.abs(quote.daysRemaining ?? 0) === 1 ? "día" : "días"}`,
      detail: `${quote.clientName || "Cliente sin identificar"} · ${new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(quote.total)}`,
      href: `/crm/presupuestos?q=${encodeURIComponent(quote.quoteNumber)}`,
      actionLabel: "Revisar presupuesto",
      entityId: quote.id,
      customerId: quote.clientId ?? undefined,
      accountKey: missionAccountKey(quote.clientId, quote.clientName, `quote:${quote.id}`),
    });
  }

  for (const quote of quotes.por_vencer.filter((item) => Boolean(item.clientId))) {
    missions.push({
      id: `quote-${quote.id}`,
      kind: "presupuesto",
      lane: "presupuestos",
      urgency: "hoy",
      score: 90 - Math.max(0, quote.daysRemaining ?? 0),
      title: `Definir ${quote.quoteNumber}`,
      reason: quote.daysRemaining === 0 ? "El presupuesto vence hoy" : `Vence en ${quote.daysRemaining} días`,
      detail: quote.clientName || "Cliente sin identificar",
      href: `/crm/presupuestos?q=${encodeURIComponent(quote.quoteNumber)}`,
      actionLabel: "Ver oportunidad",
      entityId: quote.id,
      customerId: quote.clientId ?? undefined,
      accountKey: missionAccountKey(quote.clientId, quote.clientName, `quote:${quote.id}`),
    });
  }

  for (const signal of priceListSignals) {
    missions.push({
      id: `price-list-${signal.id}`,
      kind: "lista",
      lane: "seguimientos",
      urgency: "hoy",
      score: signal.recipientType === "prospecto" ? 89 : 82,
      title: `Revisar la lista enviada a ${signal.recipientName}`,
      reason: `${signal.priceListName} · ${signal.purpose}`,
      detail: `Seguimiento previsto para ${signal.followUpOn}`,
      href: `/prices?list=${signal.priceListId}`,
      actionLabel: "Ver lista",
      entityId: signal.id,
      customerId: signal.customerId ?? undefined,
      accountKey: missionAccountKey(signal.customerId, signal.recipientName, `price-list:${signal.id}`),
      phone: whatsappPhone(signal.recipientPhone),
      priceListSignalId: signal.id,
    });
  }

  const clientBuckets = [
    { key: "perdido", score: 86, urgency: "ahora" as const, reason: "Se alejó más del doble de su ritmo habitual" },
    { key: "riesgo", score: 78, urgency: "hoy" as const, reason: "Está fuera de su ritmo habitual de compra" },
    { key: "contactar", score: 68, urgency: "hoy" as const, reason: "Llegó su fecha estimada de recompra" },
  ];
  for (const bucket of clientBuckets) {
    for (const client of (clients.groups[bucket.key] ?? [])) {
      missions.push({
        id: `client-${client.customerId}`,
        kind: "cliente",
        lane: bucket.key === "perdido" ? "reactivacion" : "recompra",
        urgency: bucket.urgency,
        score: bucket.score + Math.min(5, Math.max(0, client.daysSinceLastPurchase ?? 0) / 30),
        title: `${bucket.key === "perdido" ? "Recuperar" : "Recontactar"} a ${client.customerName}`,
        reason: bucket.reason,
        detail: client.daysSinceLastPurchase == null ? client.zona : `${client.daysSinceLastPurchase} días desde la última compra · ${client.zona}`,
        href: `/crm/clientes/${client.customerId}`,
        actionLabel: "Abrir ficha 360°",
        entityId: client.customerId,
        customerId: client.customerId,
        accountKey: `customer:${client.customerId}`,
        phone: whatsappPhone(client.phone),
        sourceBucket: bucket.key as "perdido" | "riesgo" | "contactar",
      });
    }
  }

  return missions
    .filter((mission) => {
      const state = missionStates[mission.id];
      if (!state) return true;
      if (state.resolution === "service_rejected") return false;
      if (state.purchaseAfterCompletion) return mission.kind === "cliente";
      return state.nextFollowupOn <= today;
    })
    .map((mission) => ({ ...mission, completedBefore: Boolean(missionStates[mission.id]) }))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}
