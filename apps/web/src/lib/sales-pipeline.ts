import "server-only";

import { reportRange } from "@/lib/administration-report-domain";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { sellerCandidates } from "@/lib/crm";
import { customerAccessIds } from "@/lib/customer-access";
import { queryWithCompanyContext } from "@/lib/db";
import { ACTIVE_LEAD_STAGES } from "@/lib/leads-domain";
import { lastDayOfMonth, monthRange } from "@/lib/month-range";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { normalizeProspectText } from "@/lib/prospect-base-domain";
import { CUSTOMERS_ALL_READ_PERMISSION, isFullAccessRole, sessionAllows, sessionCanUseCrm } from "@/lib/route-auth";
import {
  buildSalesPipeline,
  type SalesPipelineMetrics,
  type SalesPipelineOpportunity,
  type SalesPipelineSignal,
  type SalesPipelineSource,
  type SalesPipelineStage,
} from "@/lib/sales-pipeline-domain";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { BUSINESS_TIME_ZONE, localDateIso } from "@/lib/timezone";

export type SalesPipelineFilters = {
  from: string;
  to: string;
  sellerId?: string;
  stage?: SalesPipelineStage;
  source?: SalesPipelineSource;
  query?: string;
};

export type SalesPipelineResult = {
  filters: SalesPipelineFilters;
  opportunities: SalesPipelineOpportunity[];
  metrics: SalesPipelineMetrics;
  sellers: Array<{ id: string; name: string }>;
};

const STAGES: readonly SalesPipelineStage[] = [
  "sin_contactar", "conversacion", "presupuestado", "por_definir", "ganado", "perdido",
];
const SOURCES: readonly SalesPipelineSource[] = ["lead", "quote", "sale"];

export function normalizeSalesPipelineFilters(
  input: Record<string, string | string[] | undefined>,
  today = localDateIso(),
): SalesPipelineFilters {
  const month = today.slice(0, 7);
  const defaultFrom = monthRange(month).start;
  const defaultTo = lastDayOfMonth(month);
  const value = (key: string) => {
    const raw = input[key];
    return (Array.isArray(raw) ? raw[0] : raw)?.trim();
  };

  const filters: SalesPipelineFilters = { from: defaultFrom, to: defaultTo };
  const from = value("from") ?? defaultFrom;
  const to = value("to") ?? defaultTo;
  try {
    // PostgreSQL dates have no year zero.
    if (from.startsWith("0000") || to.startsWith("0000")) throw new Error("Fecha inválida");
    const range = reportRange(from, to, today);
    filters.from = range.from;
    filters.to = range.to;
  } catch {
    // An invalid reporting range falls back to the local calendar month.
  }

  const stage = STAGES.find((candidate) => candidate === value("stage"));
  const source = SOURCES.find((candidate) => candidate === value("source"));
  const sellerId = value("sellerId");
  const query = value("query") || value("q");
  if (stage) filters.stage = stage;
  if (source) filters.source = source;
  if (sellerId) filters.sellerId = sellerId;
  if (query) filters.query = query;
  return filters;
}

type PipelineRow = {
  source: SalesPipelineSource;
  id: string;
  document_number: string | null;
  client_id: string | null;
  converted_client_id: string | null;
  related_quote_id: string | null;
  account_name: string | null;
  phone: string | null;
  email: string | null;
  lead_stage: SalesPipelineSignal["leadStage"];
  quote_status: SalesPipelineSignal["quoteStatus"];
  quote_expires_on: string | null;
  amount: string | null;
  created_at: string | null;
  stage_changed_at: string | null;
  closed_at: string | null;
  next_followup_on: string | null;
  client_owner_id: string | null;
  client_owner_name: string | null;
  lead_seller_id: string | null;
  lead_seller_name: string | null;
  document_seller_id: string | null;
  document_seller_name: string | null;
  reliable_stage_date: boolean;
};

const PIPELINE_SQL = `
WITH period AS (
  SELECT $5::date AS from_date, $6::date AS to_date,
         $5::date::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}' AS from_time,
         ($6::date + 1)::timestamp AT TIME ZONE '${BUSINESS_TIME_ZONE}' AS end_time
),
company_profiles AS (
  SELECT DISTINCT p.id, p.full_name, p.username,
         COALESCE(NULLIF(BTRIM(p.full_name), ''), NULLIF(BTRIM(p.username), ''), NULLIF(BTRIM(p.email), '')) AS name
    FROM usuario_empresa ue
    JOIN profiles p ON p.id = ue.id_usuario
   WHERE ue.empresa_id = $1
),
profile_aliases AS (
  SELECT alias, MIN(id::text)::uuid AS id
    FROM company_profiles
   CROSS JOIN LATERAL (VALUES
     (UPPER(BTRIM(full_name))), (UPPER(BTRIM(username))), (UPPER(split_part(BTRIM(full_name), ' ', 1)))
   ) AS aliases(alias)
   WHERE alias <> ''
   GROUP BY alias
  HAVING COUNT(DISTINCT id) = 1
),
visible_quotes AS NOT MATERIALIZED (
  SELECT q.id, q.client_id, q.seller_id, q.created_by_profile_id, q.converted_order_id,
         q.status, q.quote_number, q.client_name, q.client_phone, q.validity_days, q.total_amount,
         q.created_at, q.approved_at,
         CASE q.status
           WHEN 'aceptada' THEN q.approved_at
           WHEN 'rechazada' THEN NULLIF(q.updated_at, q.created_at)
         END AS close_time
    FROM quotes q
   WHERE q.empresa_id = $1
     AND ($2::uuid[] IS NULL OR q.client_id = ANY($2) OR q.seller_id = $3::uuid OR q.created_by_profile_id = $3::uuid)
),
visible_sales AS NOT MATERIALIZED (
  SELECT s.id, s.client_id, s.seller_id, s.seller_name, s.sale_number, s.client_name,
         s.total_amount, s.sale_date, s.created_at
    FROM sales s
   WHERE s.empresa_id = $1
     AND ${canonicalSalesSourceSql("s")}
     AND ${normalizedOrderStatusSql("s")} <> 'cancelado'
     AND ($2::uuid[] IS NULL OR s.client_id = ANY($2) OR s.seller_id = $3::uuid
          OR (s.seller_id IS NULL AND UPPER(BTRIM(s.seller_name)) = ANY($4::text[])))
),
period_quotes AS (
  SELECT q.id, q.status, q.converted_order_id
    FROM visible_quotes q, period
   WHERE q.status = 'pendiente' OR (q.close_time >= period.from_time AND q.close_time < period.end_time)
),
period_sales AS (
  SELECT s.id FROM visible_sales s, period
   WHERE s.sale_date BETWEEN period.from_date AND period.to_date
),
pipeline_quotes AS (
  SELECT q.*
    FROM visible_quotes q
   WHERE q.id IN (SELECT id FROM period_quotes)
      OR (q.status = 'aceptada' AND q.converted_order_id IN (SELECT id FROM period_sales))
),
pipeline_sales AS (
  SELECT s.*
    FROM visible_sales s
   WHERE s.id IN (SELECT id FROM period_sales)
      OR s.id IN (SELECT converted_order_id FROM period_quotes WHERE status = 'aceptada')
),
quote_sale_links AS (
  SELECT DISTINCT ON (q.converted_order_id) q.converted_order_id AS sale_id, q.id AS quote_id
    FROM pipeline_quotes q
   WHERE q.status = 'aceptada' AND q.converted_order_id IS NOT NULL
   ORDER BY q.converted_order_id, q.approved_at DESC NULLS LAST, q.id
),
pipeline_leads AS (
  SELECT l.*
    FROM crm_leads l, period
   WHERE l.empresa_id = $1
     AND ($2::uuid[] IS NULL OR UPPER(BTRIM(l.assigned_seller)) = ANY($4::text[]))
     AND (l.stage IN (${ACTIVE_LEAD_STAGES.map((stage) => `'${stage}'`).join(", ")})
          OR (l.stage IN ('convertido', 'descartado') AND l.updated_at >= period.from_time AND l.updated_at < period.end_time))
),
signals AS (
  SELECT 'lead' AS source, l.id, NULL::text AS document_number, NULL::uuid AS client_id,
         l.converted_client_id, NULL::uuid AS related_quote_id, l.name AS account_name, l.phone, l.email,
         l.stage::text AS lead_stage, NULL::text AS quote_status, NULL::date AS quote_expires_on, NULL::numeric AS amount,
         l.created_at, CASE WHEN l.stage = 'nuevo' THEN l.created_at ELSE l.updated_at END AS stage_time,
         CASE WHEN l.stage IN ('convertido', 'descartado') THEN l.updated_at END AS close_time,
         NULL::date AS sale_date, l.next_followup AS stored_followup, l.updated_at,
         NULLIF(BTRIM(l.assigned_seller), '') AS lead_seller_name, NULL::uuid AS document_seller_id,
         NULL::text AS document_seller_name, l.stage = 'nuevo' AND l.updated_at = l.created_at AS reliable_stage_date
    FROM pipeline_leads l
  UNION ALL
  SELECT 'quote', q.id, q.quote_number, q.client_id, NULL, NULL, q.client_name, q.client_phone, NULL,
         NULL, q.status::text, (q.created_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date + q.validity_days::integer, q.total_amount,
         q.created_at, COALESCE(q.close_time, q.created_at), q.close_time, NULL, NULL, NULL, NULL,
         COALESCE(q.seller_id, q.created_by_profile_id), NULL,
         CASE WHEN q.status = 'pendiente' THEN q.created_at IS NOT NULL ELSE q.status = 'aceptada' AND q.close_time IS NOT NULL END
    FROM pipeline_quotes q
  UNION ALL
  SELECT 'sale', s.id, s.sale_number, s.client_id, NULL, link.quote_id, s.client_name, NULL, NULL,
         NULL, NULL, NULL, s.total_amount, s.created_at, NULL, NULL, s.sale_date, NULL, NULL, NULL,
         s.seller_id, NULLIF(BTRIM(s.seller_name), ''), s.sale_date IS NOT NULL
    FROM pipeline_sales s
    LEFT JOIN quote_sale_links link ON link.sale_id = s.id
),
event_targets AS (
  SELECT source, id FROM signals WHERE source IN ('lead', 'quote')
  UNION
  SELECT 'customer', COALESCE(client_id, converted_client_id)
    FROM signals
   WHERE COALESCE(client_id, converted_client_id) IS NOT NULL
     AND ($2::uuid[] IS NULL OR COALESCE(client_id, converted_client_id) = ANY($2))
),
followup_events AS (
  SELECT target.source, target.id AS entity_id, a.id AS event_id, a.occurred_at AS event_time, a.next_followup
    FROM crm_sales_activities a
    JOIN event_targets target ON (target.source = 'lead' AND target.id = a.lead_id)
                              OR (target.source = 'customer' AND target.id = a.customer_id)
   WHERE a.empresa_id = $1 AND ($2::uuid[] IS NULL OR a.seller_id = $3)
  UNION ALL
  SELECT target.source, target.id, m.id, m.completed_at, m.next_followup_on
    FROM sales_mission_completions m
    JOIN event_targets target ON target.id = m.entity_id
     AND m.mission_kind = CASE target.source WHEN 'quote' THEN 'presupuesto' WHEN 'customer' THEN 'cliente' ELSE 'lead' END
   WHERE m.empresa_id = $1 AND ($2::uuid[] IS NULL OR m.seller_id = $3)
),
latest_followup AS (
  SELECT DISTINCT ON (source, entity_id) source, entity_id, event_time, next_followup
    FROM followup_events
   WHERE next_followup IS NOT NULL
   ORDER BY source, entity_id, event_time DESC NULLS LAST, event_id DESC
)
SELECT s.source, s.id::text, s.document_number, s.client_id::text, s.converted_client_id::text,
       s.related_quote_id::text,
       COALESCE(NULLIF(BTRIM(s.account_name), ''), NULLIF(BTRIM(c.display_name), ''), c.legal_name) AS account_name,
       COALESCE(NULLIF(BTRIM(s.phone), ''), c.phone) AS phone,
       COALESCE(NULLIF(BTRIM(s.email), ''), c.email) AS email,
       s.lead_stage, s.quote_status, s.quote_expires_on::text, s.amount::text,
       (s.created_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::text AS created_at,
       COALESCE(s.sale_date, (COALESCE(s.stage_time, CASE WHEN s.source = 'lead' THEN entity_event.event_time END)
         AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date)::text AS stage_changed_at,
       COALESCE(s.sale_date, (s.close_time AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date)::text AS closed_at,
       (CASE
         WHEN s.stored_followup IS NOT NULL AND (entity_event.event_time IS NULL OR s.updated_at > entity_event.event_time)
           THEN s.stored_followup
         WHEN s.source = 'lead' OR COALESCE(entity_event.event_time >= customer_event.event_time, customer_event.event_time IS NULL)
           THEN COALESCE(entity_event.next_followup, s.stored_followup)
         ELSE customer_event.next_followup
       END)::text AS next_followup_on,
       COALESCE(c.origin_seller_id, owner_alias.id, c.assigned_seller_id, assigned_alias.id)::text AS client_owner_id,
       COALESCE(owner.name, NULLIF(BTRIM(c.seller_name), ''), NULLIF(BTRIM(c.assigned_seller), '')) AS client_owner_name,
       lead_seller.id::text AS lead_seller_id, COALESCE(lead_seller.name, s.lead_seller_name) AS lead_seller_name,
       COALESCE(s.document_seller_id, document_alias.id)::text AS document_seller_id,
       COALESCE(document_seller.name, s.document_seller_name) AS document_seller_name,
       COALESCE(s.reliable_stage_date, false) AS reliable_stage_date
  FROM signals s
  LEFT JOIN clients c ON c.id = COALESCE(s.client_id, s.converted_client_id) AND c.empresa_id = $1
  LEFT JOIN profile_aliases owner_alias ON owner_alias.alias = UPPER(BTRIM(c.seller_name))
  LEFT JOIN profile_aliases assigned_alias ON assigned_alias.alias = UPPER(BTRIM(c.assigned_seller))
  LEFT JOIN company_profiles owner ON owner.id = COALESCE(c.origin_seller_id, owner_alias.id, c.assigned_seller_id, assigned_alias.id)
  LEFT JOIN profile_aliases lead_alias ON lead_alias.alias = UPPER(s.lead_seller_name)
  LEFT JOIN company_profiles lead_seller ON lead_seller.id = lead_alias.id
  LEFT JOIN profile_aliases document_alias ON document_alias.alias = UPPER(s.document_seller_name)
  LEFT JOIN company_profiles document_seller ON document_seller.id = COALESCE(s.document_seller_id, document_alias.id)
  LEFT JOIN latest_followup entity_event ON entity_event.source = s.source AND entity_event.entity_id = s.id
  LEFT JOIN latest_followup customer_event ON customer_event.source = 'customer' AND customer_event.entity_id = s.client_id
`;

function mapSignal(row: PipelineRow): SalesPipelineSignal {
  const id = encodeURIComponent(row.id);
  const number = row.document_number?.trim() || null;
  const href = {
    lead: `/crm/leads?lead=${id}`,
    quote: `/crm/presupuestos?q=${encodeURIComponent(number ?? row.account_name ?? "")}`,
    sale: `/sales/${id}`,
  }[row.source];
  const amount = row.amount === null ? null : Number(row.amount);
  return {
    id: `${row.source}:${row.id}`,
    source: row.source,
    documentId: row.id,
    documentNumber: number,
    clientId: row.client_id,
    convertedClientId: row.converted_client_id,
    relatedQuoteId: row.related_quote_id,
    accountName: row.account_name ?? "",
    phone: row.phone ?? "",
    email: row.email ?? "",
    leadStage: row.lead_stage,
    quoteStatus: row.quote_status,
    quoteExpiresOn: row.quote_expires_on,
    amount: amount !== null && Number.isFinite(amount) ? amount : null,
    createdAt: row.created_at ?? "",
    stageChangedAt: row.stage_changed_at,
    closedAt: row.closed_at,
    nextFollowupOn: row.next_followup_on,
    clientOwnerId: row.client_owner_id,
    clientOwnerName: row.client_owner_name,
    leadSellerId: row.lead_seller_id,
    leadSellerName: row.lead_seller_name,
    documentSellerId: row.document_seller_id,
    documentSellerName: row.document_seller_name,
    href,
    reliableStageDate: row.reliable_stage_date,
  };
}

function sellerGroups(signals: SalesPipelineSignal[], today: string) {
  // Group across the entire bounded read so a quote can inherit its linked sale's
  // attribution even when its sale falls outside the report's Won window.
  const quoteDays = new Map(signals.filter((signal) => signal.source === "quote")
    .map((quote) => [quote.documentId, quote.closedAt]));
  let from = today;
  let to = today;
  for (const signal of signals) {
    for (const date of [signal.closedAt, signal.stageChangedAt, signal.createdAt]) {
      const day = date?.slice(0, 10);
      if (!day) continue;
      if (day < from) from = day;
      if (day > to) to = day;
    }
  }
  const attributableSignals = signals.map((signal) => {
    if (signal.source !== "sale" || !signal.relatedQuoteId || signal.closedAt) return signal;
    // The fallback lets the domain group an undated sale for attribution only.
    return { ...signal, closedAt: quoteDays.get(signal.relatedQuoteId) ?? null };
  });
  return buildSalesPipeline(attributableSignals, { from, to, today }).opportunities;
}

function matchesFilters(opportunity: SalesPipelineOpportunity, filters: SalesPipelineFilters, query: string) {
  if (filters.stage && opportunity.stage !== filters.stage) return false;
  const documents = [opportunity.primary, ...opportunity.related];
  if (filters.source && !documents.some((document) => document.source === filters.source)) return false;
  return !query || normalizeProspectText(opportunity.responsibleName).includes(query) || documents.some((document) =>
    [document.accountName, document.documentNumber, document.phone, document.email]
      .some((field) => normalizeProspectText(field).includes(query)));
}

export async function getSalesPipeline(session: AuthSession, input: SalesPipelineFilters): Promise<SalesPipelineResult> {
  if (!(await sessionCanUseCrm(session))) throw new ApiError(403, "Sin permiso para consultar el CRM");

  const today = localDateIso();
  const filters = normalizeSalesPipelineFilters(input, today);
  const global = isFullAccessRole(session.role) || await sessionAllows(session, [CUSTOMERS_ALL_READ_PERMISSION]);
  const portfolio = global ? null : (await customerAccessIds(session) ?? []);
  if (!global) delete filters.sellerId;

  const { rows } = await queryWithCompanyContext<PipelineRow>(
    session.companyId,
    PIPELINE_SQL,
    [session.companyId, portfolio, session.userId, sellerCandidates(session), filters.from, filters.to],
    { cache: false },
  );
  let signals = rows.map(mapSignal);
  const sellers = new Map<string, string>();
  if (global) {
    const groups = sellerGroups(signals, today);
    const sellerSignals = new Set<string>();
    for (const opportunity of groups) {
      const { responsibleId, responsibleName, primary, related } = opportunity;
      if (responsibleId) sellers.set(responsibleId, responsibleName);
      if (responsibleId === filters.sellerId) {
        sellerSignals.add(primary.id);
        for (const signal of related) sellerSignals.add(signal.id);
      }
    }
    if (filters.sellerId) signals = signals.filter(({ id }) => sellerSignals.has(id));
  }

  const result = buildSalesPipeline(signals, { from: filters.from, to: filters.to, today });
  const query = normalizeProspectText(filters.query);
  return {
    filters,
    opportunities: result.opportunities.filter((opportunity) => matchesFilters(opportunity, filters, query)),
    metrics: result.metrics,
    sellers: [...sellers].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "es")),
  };
}
