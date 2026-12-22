import { eligibleExpiredQuote } from "./crm-missions";
import { normalizeProspectPhone, normalizeProspectText } from "./prospect-base-domain";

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
  resumedQuote?: boolean;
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
export type SalesPipelineConversionDetails = Record<"quote" | "lead", SalesPipelineOpportunity[]>;

type PipelineOptions = { from: string; to: string; today: string; sellerId?: string };
type ClosedStage = "ganado" | "perdido";
type ClosedSignal = {
  signal: SalesPipelineSignal;
  stage: ClosedStage;
  day: number | null;
  inPeriod: boolean;
};
type ClosedOpportunity = {
  primary: SalesPipelineSignal;
  stage: ClosedStage;
  related: SalesPipelineSignal[];
  inPeriod: boolean;
};
type AccountAlias = "phone" | "email" | "name";
type AccountGroup = {
  key: string;
  documents: SalesPipelineSignal[];
  aliases: Record<AccountAlias, Set<string>>;
};

const DAY_MS = 86_400_000;
const ACCOUNT_ALIASES: AccountAlias[] = ["phone", "email", "name"];

function documentKey(signal: SalesPipelineSignal): string {
  return `${signal.source}:${signal.documentId}`;
}

function accountAliases(signal: SalesPipelineSignal): Record<AccountAlias, string> {
  const phone = normalizeProspectPhone(signal.phone) || signal.phone.replace(/\D/g, "");
  const email = signal.email.trim().toLowerCase();
  const name = normalizeProspectText(signal.accountName);
  return {
    phone: phone ? `phone:${phone}` : "",
    email: email ? `email:${email}` : "",
    name: name ? `name:${name}` : "",
  };
}

function strongestAccountKey(signal: SalesPipelineSignal, aliases: Record<AccountAlias, string>): string {
  const clientId = signal.clientId?.trim();
  if (clientId) return `client:${clientId}`;
  return aliases.phone || aliases.email || aliases.name || `document:${documentKey(signal)}`;
}

export function normalizeOpportunityIdentity(signal: SalesPipelineSignal): string {
  return strongestAccountKey(signal, accountAliases(signal));
}

function hasConflictingContacts(groups: AccountGroup[], kind: "phone" | "email"): boolean {
  const [first, ...others] = groups.map(({ aliases }) => aliases[kind]).filter((values) => values.size > 0);
  return others.length > 0 && ![...first].some((value) => others.every((values) => values.has(value)));
}

function aliasIsUnambiguous(groups: AccountGroup[], kind: AccountAlias): boolean {
  if (groups.filter(({ key }) => key.startsWith("client:")).length > 1) return false;
  if (kind !== "phone" && hasConflictingContacts(groups, "phone")) return false;
  if (kind === "name" && hasConflictingContacts(groups, "email")) return false;
  return true;
}

function uniqueAliasTarget(group: AccountGroup, kind: AccountAlias, groupsByAlias: Map<string, AccountGroup[]>): AccountGroup | undefined {
  let target: AccountGroup | undefined;
  for (const alias of group.aliases[kind]) {
    for (const candidate of groupsByAlias.get(alias) ?? []) {
      if (candidate === group || candidate === target || !aliasIsUnambiguous([group, candidate], kind)) continue;
      if (target) return undefined;
      target = candidate;
    }
  }
  return target;
}

function mergeByAlias(groups: AccountGroup[], kind: AccountAlias): AccountGroup[] {
  const groupsByAlias = new Map<string, AccountGroup[]>();
  for (const group of groups) {
    for (const alias of group.aliases[kind]) {
      const matching = groupsByAlias.get(alias);
      if (matching) matching.push(group);
      else groupsByAlias.set(alias, [group]);
    }
  }

  const targets = new Map<AccountGroup, AccountGroup>();
  for (const group of groups) {
    if (group.key.startsWith("client:")) continue;
    const target = uniqueAliasTarget(group, kind, groupsByAlias);
    if (target) targets.set(group, target);
  }

  const groupsByTarget = new Map<AccountGroup, AccountGroup[]>();
  for (const [group, target] of targets) {
    // Two unresolved groups must choose each other to avoid absorbing an ambiguous intermediary.
    if (!target.key.startsWith("client:") && targets.get(target) !== group) continue;
    if (groupsByTarget.has(group)) continue;
    const matches = groupsByTarget.get(target);
    if (matches) matches.push(group);
    else groupsByTarget.set(target, [group]);
  }

  const absorbed = new Set<AccountGroup>();
  const merged = new Map<AccountGroup, AccountGroup>();
  for (const [group, matches] of groupsByTarget) {
    const connected = [group, ...matches];
    // A client lacking a stronger contact must not bridge incompatible prospects.
    if (!aliasIsUnambiguous(connected, kind)) continue;
    const primary = connected.find(({ key }) => key.startsWith("client:"))
      ?? connected.find(({ key }) => key.startsWith("phone:"))
      ?? connected.find(({ key }) => key.startsWith("email:"))
      ?? group;
    merged.set(group, {
      key: primary.key,
      documents: connected.flatMap(({ documents }) => documents),
      aliases: {
        phone: new Set(connected.flatMap(({ aliases }) => [...aliases.phone])),
        email: new Set(connected.flatMap(({ aliases }) => [...aliases.email])),
        name: new Set(connected.flatMap(({ aliases }) => [...aliases.name])),
      },
    });
    for (const match of matches) absorbed.add(match);
  }

  return groups.filter((group) => !absorbed.has(group)).map((group) => merged.get(group) ?? group);
}

function accountKeys(signals: SalesPipelineSignal[]): Map<SalesPipelineSignal, string> {
  const groupsByKey = new Map<string, AccountGroup>();
  for (const signal of signals) {
    const aliases = accountAliases(signal);
    const key = strongestAccountKey(signal, aliases);
    const group = groupsByKey.get(key) ?? {
      key,
      documents: [],
      aliases: { phone: new Set<string>(), email: new Set<string>(), name: new Set<string>() },
    };
    group.documents.push(signal);
    for (const kind of ACCOUNT_ALIASES) {
      if (aliases[kind]) group.aliases[kind].add(aliases[kind]);
    }
    groupsByKey.set(key, group);
  }
  const accounts = ACCOUNT_ALIASES.reduce(mergeByAlias, [...groupsByKey.values()]);
  const keys = new Map<SalesPipelineSignal, string>();
  for (const { key, documents } of accounts) {
    for (const document of documents) keys.set(document, key);
  }
  return keys;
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
    if (today !== null && dueDay !== null && dueDay < today
      && !eligibleExpiredQuote(signal.quoteExpiresOn, Boolean(signal.resumedQuote))) return null;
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
  assignedLead?: SalesPipelineSignal,
): SalesPipelineOpportunity {
  const documents = [primary, ...related];
  const quote = documents.find((signal) => signal.source === "quote");
  const lead = documents.find((signal) => signal.source === "lead");
  const [responsibleId, responsibleName] = responsibleFor(assignedLead ? [...documents, assignedLead] : documents);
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
  const salesByCustomer = new Map<string, ClosedOpportunity>();
  const rejectedByAccount = new Map<string, ClosedOpportunity>();
  const lossKeys = accountKeys(closed.filter(({ stage, inPeriod }) => stage === "perdido" && inPeriod).map(({ signal }) => signal));

  for (const { signal, stage, inPeriod } of closed) {
    if (signal.source !== "sale") continue;
    const opportunity = { primary: signal, stage, related: [], inPeriod };
    opportunities.push(opportunity);
    const customerId = customerIdOf(signal);
    if (inPeriod && customerId && !salesByCustomer.has(customerId)) {
      salesByCustomer.set(customerId, opportunity);
    }
    if (signal.relatedQuoteId && !salesByQuote.has(signal.relatedQuoteId)) {
      salesByQuote.set(signal.relatedQuoteId, opportunity);
    }
  }

  for (const { signal, stage, inPeriod } of closed) {
    if (signal.source !== "quote") continue;
    const sale = stage === "ganado" ? salesByQuote.get(signal.documentId) : undefined;
    if (!inPeriod && !sale?.inPeriod) continue;
    const opportunity = sale ?? { primary: signal, stage, related: [], inPeriod };
    if (sale) sale.related.push(signal);
    else opportunities.push(opportunity);

    const customerId = customerIdOf(signal) ?? (sale ? customerIdOf(sale.primary) : null);
    if (stage === "ganado" && customerId && !wonByCustomer.has(customerId)) {
      wonByCustomer.set(customerId, opportunity);
    }
    const identity = lossKeys.get(signal);
    if (identity && !rejectedByAccount.has(identity)) {
      rejectedByAccount.set(identity, opportunity);
    }
  }

  for (const { signal, stage, inPeriod } of closed) {
    if (signal.source !== "lead" || !inPeriod) continue;
    const customerId = customerIdOf(signal);
    const equivalent = stage === "ganado"
      ? wonByCustomer.get(customerId ?? "") ?? salesByCustomer.get(customerId ?? "")
      : rejectedByAccount.get(lossKeys.get(signal) ?? "");
    if (equivalent) equivalent.related.push(signal);
    else opportunities.push({ primary: signal, stage, related: [], inPeriod });
  }

  return opportunities;
}

export function buildSalesPipeline(
  signals: SalesPipelineSignal[],
  options: PipelineOptions,
): {
  opportunities: SalesPipelineOpportunity[];
  metrics: SalesPipelineMetrics;
  sellers: Array<{ id: string; name: string }>;
  conversionDetails: SalesPipelineConversionDetails;
} {
  const today = calendarDay(options.today);
  const from = calendarDay(options.from);
  const to = calendarDay(options.to);
  const seenDocuments = new Set<string>();
  const active: SalesPipelineSignal[] = [];
  const closed: ClosedSignal[] = [];

  for (const signal of [...signals].sort(newestFirst)) {
    const document = documentKey(signal);
    if (seenDocuments.has(document)) continue;
    seenDocuments.add(document);

    const stage = resolvedStage(signal);
    if (stage) {
      const day = resolutionDay(signal);
      const inPeriod = day !== null && from !== null && to !== null && day >= from && day <= to;
      closed.push({ signal, stage, day, inPeriod });
    } else if (activeStage(signal, today)) {
      active.push(signal);
    }
  }

  const openByAccount = new Map<string, SalesPipelineSignal[]>();
  const openKeys = accountKeys(active);
  for (const signal of active) {
    const identity = openKeys.get(signal) ?? normalizeOpportunityIdentity(signal);
    const account = openByAccount.get(identity);
    if (account) account.push(signal);
    else openByAccount.set(identity, [signal]);
  }

  const opportunities: SalesPipelineOpportunity[] = [];
  for (const [identity, documents] of openByAccount) {
    const primary = documents.find((document) => document.source === "quote") ?? documents[0];
    const stage = activeStage(primary, today);
    if (stage) {
      opportunities.push(makeOpportunity(identity, stage, primary, documents.filter((document) => document !== primary), today));
    }
  }

  // Use the same alias/ambiguity rules for attribution as for a pending quote.
  // An active prospect supplies seller evidence only, never a second closed document.
  const rejected = closed.filter(({ signal, stage, inPeriod }) =>
    signal.source === "quote" && stage === "perdido" && inPeriod).map(({ signal }) => signal);
  const attributionKeys = rejected.length ? accountKeys([...active, ...rejected]) : openKeys;
  const assignedLeads = new Map<string, SalesPipelineSignal>();
  for (const signal of active) {
    const key = attributionKeys.get(signal);
    if (key && signal.source === "lead" && (signal.leadSellerId || signal.leadSellerName) && !assignedLeads.has(key)) {
      assignedLeads.set(key, signal);
    }
  }

  const sellers = new Map<string, string>();
  for (const { responsibleId, responsibleName } of opportunities) {
    if (responsibleId) sellers.set(responsibleId, responsibleName);
  }

  // Resolve the entire roster once. A linked group can contribute a quote
  // conversion even when the canonical sale date is outside the Won window.
  const sellerClosedSignals = new Set<SalesPipelineSignal>();
  const closedByDocument = new Map<SalesPipelineSignal, SalesPipelineOpportunity>();
  closed.sort((a, b) => (b.day ?? -Infinity) - (a.day ?? -Infinity) || newestFirst(a.signal, b.signal));
  for (const { primary, stage, related, inPeriod } of consolidateClosed(closed)) {
    const key = attributionKeys.get(primary);
    const opportunity = makeOpportunity(`closed:${documentKey(primary)}`, stage, primary, related, today, key ? assignedLeads.get(key) : undefined);
    const { responsibleId, responsibleName } = opportunity;
    if (responsibleId) sellers.set(responsibleId, responsibleName);
    if (inPeriod) opportunities.push(opportunity);
    closedByDocument.set(primary, opportunity);
    for (const signal of related) closedByDocument.set(signal, opportunity);
    if (options.sellerId && responsibleId === options.sellerId) {
      sellerClosedSignals.add(primary);
      for (const signal of related) sellerClosedSignals.add(signal);
    }
  }

  const selected = options.sellerId
    ? opportunities.filter(({ responsibleId }) => responsibleId === options.sellerId)
    : opportunities;
  const resolvedInPeriod = closed.filter(({ signal, inPeriod }) =>
    inPeriod && (!options.sellerId || sellerClosedSignals.has(signal)));
  const conversionDetails: SalesPipelineConversionDetails = { quote: [], lead: [] };
  for (const { signal, stage } of resolvedInPeriod) {
    if (signal.source === "sale") continue;
    const group = closedByDocument.get(signal);
    const detail = makeOpportunity(`conversion:${documentKey(signal)}`, stage, signal, [], today);
    if (group) {
      detail.responsibleId = group.responsibleId;
      detail.responsibleName = group.responsibleName;
    }
    conversionDetails[signal.source].push(detail);
  }
  const metrics: SalesPipelineMetrics = {
    openCount: 0,
    openAmount: 0,
    wonCount: 0,
    wonAmount: 0,
    lostCount: 0,
    lostAmount: 0,
    quoteConversion: pipelineConversion(
      resolvedInPeriod.filter(({ signal, stage }) => signal.source === "quote" && stage === "ganado").length,
      resolvedInPeriod.filter(({ signal, stage }) => signal.source === "quote" && stage === "perdido").length,
    ),
    leadConversion: pipelineConversion(
      resolvedInPeriod.filter(({ signal, stage }) => signal.source === "lead" && stage === "ganado").length,
      resolvedInPeriod.filter(({ signal, stage }) => signal.source === "lead" && stage === "perdido").length,
    ),
  };
  for (const { stage, value } of selected) {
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

  return {
    opportunities: selected,
    metrics,
    conversionDetails,
    sellers: [...sellers].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "es")),
  };
}
