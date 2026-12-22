import { normalizeProspectText } from "./prospect-base-domain";

export type SalesPipelineStage = "sin_contactar" | "conversacion" | "presupuestado" | "por_definir" | "ganado" | "perdido";
export type SalesPipelineSource = "lead" | "quote" | "sale";
export type SalesPipelineSignal = {
  id: string;
  source: SalesPipelineSource;
  documentId: string;
  documentNumber: string | null;
  clientId: string | null;
  convertedClientId: string | null;
  // Sales carry the quote link separately from their own document identity.
  relatedQuoteId: string | null;
  accountName: string;
  phone: string;
  email: string;
  leadStage: "nuevo" | "contactado" | "interesado" | "convertido" | "descartado" | null;
  quoteStatus: "pendiente" | "aceptada" | "rechazada" | null;
  quoteExpiresOn: string | null;
  amount: number | null;
  createdAt: string;
  stageChangedAt: string | null;
  closedAt: string | null;
  nextFollowupOn: string | null;
  clientOwnerId: string | null;
  clientOwnerName: string | null;
  leadSellerId: string | null;
  leadSellerName: string | null;
  documentSellerId: string | null;
  documentSellerName: string | null;
  href: string;
  reliableStageDate: boolean;
};
export type SalesPipelineOpportunity = {
  key: string;
  accountName: string;
  stage: SalesPipelineStage;
  value: number | null;
  responsibleId: string | null;
  responsibleName: string;
  primary: SalesPipelineSignal;
  related: SalesPipelineSignal[];
  ageDays: number | null;
  approximateAge: boolean;
  nextFollowupOn: string | null;
  overdue: boolean;
  customerId: string | null;
  leadId: string | null;
  quoteId: string | null;
};
export type SalesPipelineMetrics = {
  openCount: number;
  openAmount: number;
  wonCount: number;
  wonAmount: number;
  lostCount: number;
  lostAmount: number;
  quoteConversion: number | null;
  leadConversion: number | null;
};

type PipelineOptions = { from: string; to: string; today: string };
type ClosedStage = "ganado" | "perdido";
type ClosedSignal = {
  signal: SalesPipelineSignal;
  stage: ClosedStage;
  day: number;
};
type ClosedOpportunity = {
  primary: SalesPipelineSignal;
  stage: ClosedStage;
  related: SalesPipelineSignal[];
};

const DAY_MS = 86_400_000;

function documentKey(signal: SalesPipelineSignal): string {
  return `${signal.source}:${signal.documentId}`;
}

export function normalizeOpportunityIdentity(signal: SalesPipelineSignal): string {
  const clientId = signal.clientId?.trim();
  if (clientId) return `client:${clientId}`;
  const phone = signal.phone.replace(/\D/g, "");
  if (phone) return `phone:${phone}`;
  const email = signal.email.trim().toLowerCase();
  if (email) return `email:${email}`;
  const name = normalizeProspectText(signal.accountName);
  if (name) return `name:${name}`;
  return `document:${documentKey(signal)}`;
}

export function pipelineConversion(accepted: number, rejected: number): number | null {
  const resolved = accepted + rejected;
  return resolved > 0 ? accepted / resolved : null;
}

function calendarDay(value: string | null): number | null {
  const date = value?.slice(0, 10);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  return timestamp / DAY_MS;
}

function newestFirst(a: SalesPipelineSignal, b: SalesPipelineSignal): number {
  const aCreated = Date.parse(a.createdAt);
  const bCreated = Date.parse(b.createdAt);
  return (Number.isFinite(bCreated) ? bCreated : -Infinity) - (Number.isFinite(aCreated) ? aCreated : -Infinity)
    || documentKey(a).localeCompare(documentKey(b))
    || a.id.localeCompare(b.id);
}

function resolvedStage(signal: SalesPipelineSignal): ClosedStage | null {
  if (signal.source === "sale") return "ganado";
  if (signal.source === "quote") {
    if (signal.quoteStatus === "aceptada") return "ganado";
    if (signal.quoteStatus === "rechazada") return "perdido";
  }
  if (signal.source === "lead") {
    if (signal.leadStage === "convertido") return "ganado";
    if (signal.leadStage === "descartado") return "perdido";
  }
  return null;
}

function resolutionDay(signal: SalesPipelineSignal): number | null {
  return calendarDay(signal.closedAt) ?? (signal.reliableStageDate ? calendarDay(signal.stageChangedAt) : null);
}

function activeStage(signal: SalesPipelineSignal, today: number | null): SalesPipelineStage | null {
  if (signal.source === "quote" && signal.quoteStatus === "pendiente") {
    const dueDay = calendarDay(signal.quoteExpiresOn);
    return today !== null && dueDay !== null && dueDay - today <= 3 ? "por_definir" : "presupuestado";
  }
  if (signal.source === "lead") {
    if (signal.leadStage === "nuevo") return "sin_contactar";
    if (signal.leadStage === "contactado" || signal.leadStage === "interesado") return "conversacion";
  }
  return null;
}

function customerIdOf(signal: SalesPipelineSignal): string | null {
  return signal.convertedClientId?.trim() || signal.clientId?.trim() || null;
}

function responsibleFor(documents: SalesPipelineSignal[]): [string | null, string] {
  for (const category of ["clientOwner", "leadSeller", "documentSeller"] as const) {
    const seller = documents.find((document) => document[`${category}Id`] || document[`${category}Name`]?.trim());
    if (seller) {
      return [seller[`${category}Id`], seller[`${category}Name`]?.trim() || "Sin nombre"];
    }
  }
  return [null, "Sin asignar"];
}

function makeOpportunity(
  key: string,
  stage: SalesPipelineStage,
  primary: SalesPipelineSignal,
  related: SalesPipelineSignal[],
  today: number | null,
): SalesPipelineOpportunity {
  const documents = [primary, ...related];
  const quote = documents.find((signal) => signal.source === "quote");
  const lead = documents.find((signal) => signal.source === "lead");
  const [responsibleId, responsibleName] = responsibleFor(documents);
  const closed = stage === "ganado" || stage === "perdido";
  const stageDay = (closed ? calendarDay(primary.closedAt) : null) ?? calendarDay(primary.stageChangedAt);
  const reliable = stageDay !== null && primary.reliableStageDate;
  const ageFrom = stageDay ?? calendarDay(primary.createdAt);
  const nextFollowupOn = primary.nextFollowupOn ?? lead?.nextFollowupOn ?? primary.quoteExpiresOn ?? null;
  const followupDay = calendarDay(nextFollowupOn);
  const amount = primary.source === "sale" ? primary.amount ?? quote?.amount : primary.amount;

  return {
    key,
    accountName: documents.find((signal) => signal.accountName.trim())?.accountName.trim() || "Sin nombre",
    stage,
    value: primary.source !== "lead" && typeof amount === "number" && Number.isFinite(amount) ? amount : null,
    responsibleId,
    responsibleName,
    primary,
    related,
    ageDays: today !== null && ageFrom !== null ? Math.max(0, today - ageFrom) : null,
    approximateAge: !reliable || ageFrom === null || today === null,
    nextFollowupOn,
    overdue: !closed && followupDay !== null && today !== null && followupDay < today,
    customerId: documents.map(customerIdOf).find(Boolean) ?? null,
    leadId: lead?.documentId ?? null,
    quoteId: quote?.documentId ?? primary.relatedQuoteId ?? null,
  };
}

function consolidateClosed(closed: ClosedSignal[]): ClosedOpportunity[] {
  const opportunities: ClosedOpportunity[] = [];
  const salesByQuote = new Map<string, ClosedOpportunity>();
  const wonByCustomer = new Map<string, ClosedOpportunity>();
  const rejectedByAccount = new Map<string, ClosedOpportunity>();

  for (const { signal, stage } of closed) {
    if (signal.source !== "sale") continue;
    const opportunity = { primary: signal, stage, related: [] };
    opportunities.push(opportunity);
    if (signal.relatedQuoteId && !salesByQuote.has(signal.relatedQuoteId)) {
      salesByQuote.set(signal.relatedQuoteId, opportunity);
    }
  }

  for (const { signal, stage } of closed) {
    if (signal.source !== "quote") continue;
    const sale = stage === "ganado" ? salesByQuote.get(signal.documentId) : undefined;
    const opportunity = sale ?? { primary: signal, stage, related: [] };
    if (sale) sale.related.push(signal);
    else opportunities.push(opportunity);

    const customerId = customerIdOf(signal) ?? (sale ? customerIdOf(sale.primary) : null);
    if (stage === "ganado" && customerId && !wonByCustomer.has(customerId)) {
      wonByCustomer.set(customerId, opportunity);
    }
    const identity = normalizeOpportunityIdentity(signal);
    if (stage === "perdido" && !rejectedByAccount.has(identity)) {
      rejectedByAccount.set(identity, opportunity);
    }
  }

  for (const { signal, stage } of closed) {
    if (signal.source !== "lead") continue;
    const customerId = customerIdOf(signal);
    const equivalent = stage === "ganado"
      ? wonByCustomer.get(customerId ?? "")
      : rejectedByAccount.get(normalizeOpportunityIdentity(signal));
    if (equivalent) equivalent.related.push(signal);
    else opportunities.push({ primary: signal, stage, related: [] });
  }

  return opportunities;
}

export function buildSalesPipeline(
  signals: SalesPipelineSignal[],
  options: PipelineOptions,
): { opportunities: SalesPipelineOpportunity[]; metrics: SalesPipelineMetrics } {
  const today = calendarDay(options.today);
  const from = calendarDay(options.from);
  const to = calendarDay(options.to);
  const seenDocuments = new Set<string>();
  const openByAccount = new Map<string, SalesPipelineSignal[]>();
  const closed: ClosedSignal[] = [];

  for (const signal of [...signals].sort(newestFirst)) {
    const document = documentKey(signal);
    if (seenDocuments.has(document)) continue;
    seenDocuments.add(document);

    const stage = resolvedStage(signal);
    if (stage) {
      const day = resolutionDay(signal);
      if (day !== null && from !== null && to !== null && day >= from && day <= to) {
        closed.push({ signal, stage, day });
      }
    } else if (activeStage(signal, today)) {
      const identity = normalizeOpportunityIdentity(signal);
      const account = openByAccount.get(identity);
      if (account) account.push(signal);
      else openByAccount.set(identity, [signal]);
    }
  }

  const opportunities: SalesPipelineOpportunity[] = [];
  for (const [identity, documents] of openByAccount) {
    const primary = documents.find((document) => document.source === "quote") ?? documents[0];
    const stage = activeStage(primary, today);
    if (stage) {
      opportunities.push(makeOpportunity(identity, stage, primary, documents.filter((document) => document !== primary), today));
    }
  }

  closed.sort((a, b) => b.day - a.day || newestFirst(a.signal, b.signal));
  for (const { primary, stage, related } of consolidateClosed(closed)) {
    opportunities.push(makeOpportunity(`closed:${documentKey(primary)}`, stage, primary, related, today));
  }

  const metrics: SalesPipelineMetrics = {
    openCount: 0,
    openAmount: 0,
    wonCount: 0,
    wonAmount: 0,
    lostCount: 0,
    lostAmount: 0,
    quoteConversion: pipelineConversion(
      closed.filter(({ signal, stage }) => signal.source === "quote" && stage === "ganado").length,
      closed.filter(({ signal, stage }) => signal.source === "quote" && stage === "perdido").length,
    ),
    leadConversion: pipelineConversion(
      closed.filter(({ signal, stage }) => signal.source === "lead" && stage === "ganado").length,
      closed.filter(({ signal, stage }) => signal.source === "lead" && stage === "perdido").length,
    ),
  };
  for (const { stage, value } of opportunities) {
    if (stage === "ganado") {
      metrics.wonCount++;
      metrics.wonAmount += value ?? 0;
    } else if (stage === "perdido") {
      metrics.lostCount++;
      metrics.lostAmount += value ?? 0;
    } else {
      metrics.openCount++;
      metrics.openAmount += value ?? 0;
    }
  }

  return { opportunities, metrics };
}
