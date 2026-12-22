import "server-only";

import { reportRange } from "@/lib/administration-report-domain";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { sellerCandidates } from "@/lib/crm";
import { SALES_ENGINE_ROLLOUT_DATE } from "@/lib/crm-missions";
import { customerAccessIds } from "@/lib/customer-access";
import { queryWithCompanyContext } from "@/lib/db";
import { discardLead } from "@/lib/leads";
import { ACTIVE_LEAD_STAGES } from "@/lib/leads-domain";
import { lastDayOfMonth, monthRange } from "@/lib/month-range";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { normalizeProspectText } from "@/lib/prospect-base-domain";
import { uuidParam } from "@/lib/request-body";
import {
  CRM_READ_PERMISSION, CUSTOMERS_ALL_READ_PERMISSION, isFullAccessRole, QUOTES_CANCEL_PERMISSION,
  requireSessionPermission, SALES_READ_PERMISSION, sessionAllows, sessionCanUseCrm,
} from "@/lib/route-auth";
import { dismissQuoteRecontact } from "@/lib/sales-missions";
import {
  buildSalesPipeline,
  type SalesPipelineConversionDetails,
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
  stageTotals: Partial<Record<SalesPipelineStage, { count: number; amount: number }>>;
  conversionDetails: SalesPipelineConversionDetails;
  metrics: SalesPipelineMetrics;
  sellers: Array<{ id: string; name: string }>;
  canFilterBySeller: boolean;
  manageableLeadIds: string[];
  accessibleCustomerIds: string[];
};

function lossReason(reason: string) {
  const normalized = reason.trim();
  if (!normalized) throw new ApiError(400, "Ingresá el motivo de la pérdida");
  if (normalized.length > 500) throw new ApiError(400, "El motivo debe tener hasta 500 caracteres");
  return normalized;
}

export async function discardPipelineLead(
  session: AuthSession,
  input: { leadId: string; reason: string },
): Promise<void> {
  await requireSessionPermission(session, [CRM_READ_PERMISSION]);
  const leadId = uuidParam(input.leadId, "Prospecto");
  await discardLead(session, leadId, lossReason(input.reason));
}

export async function rejectPipelineQuote(
  session: AuthSession,
  input: { quoteId: string; reason: string },
): Promise<void> {
  await requireSessionPermission(session, [CRM_READ_PERMISSION]);
  await requireSessionPermission(session, [QUOTES_CANCEL_PERMISSION]);
  const quoteId = uuidParam(input.quoteId, "Presupuesto").toLowerCase();
  await dismissQuoteRecontact(session, {
    quoteId,
    missionKey: `quote-${quoteId}`,
    reason: lossReason(input.reason),
  });
}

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
  resumed_quote: boolean;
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
  manageable_lead: boolean | null;
  accessible_customer_id: string | null;
};

const QUOTE_ACCESS_SQL = `($2::uuid[] IS NULL OR q.client_id = ANY($2)
  OR q.seller_id = $3::uuid OR q.created_by_profile_id = $3::uuid)`;
const LEAD_ACCESS_SQL = "($2::uuid[] IS NULL OR UPPER(BTRIM(l.assigned_seller)) = ANY($4::text[]))";
const QUOTE_REJECTIONS_SQL = `
  SELECT m.entity_id AS quote_id, MIN(m.completed_at) AS rejected_at
    FROM sales_mission_completions m
   WHERE m.empresa_id = $1 AND m.mission_kind = 'presupuesto' AND m.resolution = 'service_rejected'
   GROUP BY m.entity_id
`;
const QUOTE_STATUS_SQL = `CASE WHEN q.status = 'pendiente' AND rejection.rejected_at IS NOT NULL
  THEN 'rechazada' ELSE q.status::text END`;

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
quote_rejections AS (
  ${QUOTE_REJECTIONS_SQL}
),
visible_followups AS NOT MATERIALIZED (
  SELECT m.id, m.entity_id, m.mission_kind, m.completed_at, m.next_followup_on
    FROM sales_mission_completions m
   WHERE m.empresa_id = $1 AND ($2::uuid[] IS NULL OR m.seller_id = $3)
     AND m.resolution <> 'service_rejected' AND m.next_followup_on IS NOT NULL
),
visible_quotes AS NOT MATERIALIZED (
  SELECT q.id, q.client_id, q.seller_id, q.created_by_profile_id, q.converted_order_id,
         ${QUOTE_STATUS_SQL} AS status, q.quote_number, q.client_name, q.client_phone, q.total_amount,
         (q.created_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date + q.validity_days::integer AS expires_on,
         q.created_at, q.approved_at, rejection.rejected_at,
         CASE q.status
           WHEN 'aceptada' THEN q.approved_at
           WHEN 'rechazada' THEN COALESCE(rejection.rejected_at, NULLIF(q.updated_at, q.created_at))
           WHEN 'pendiente' THEN rejection.rejected_at
         END AS close_time
    FROM quotes q
    LEFT JOIN quote_rejections rejection ON rejection.quote_id = q.id
   WHERE q.empresa_id = $1 AND ${QUOTE_ACCESS_SQL}
),
visible_sales AS NOT MATERIALIZED (
  SELECT s.id, s.client_id, s.seller_id, s.seller_name, s.sale_number, s.client_name,
         s.total_amount, s.sale_date, s.created_at
    FROM sales s
   WHERE s.empresa_id = $1 AND $7::boolean
     AND ${canonicalSalesSourceSql("s")}
     AND ${normalizedOrderStatusSql("s")} <> 'cancelado'
     AND ($2::uuid[] IS NULL OR s.client_id = ANY($2) OR s.seller_id = $3::uuid
          OR (s.seller_id IS NULL AND UPPER(BTRIM(s.seller_name)) = ANY($4::text[])))
),
period_quotes AS (
  SELECT q.id, q.status, q.converted_order_id
    FROM visible_quotes q, period
   WHERE (q.status = 'pendiente' AND (
            q.expires_on IS NULL OR q.expires_on >= LEAST($8::date, '${SALES_ENGINE_ROLLOUT_DATE}'::date)
            OR q.id IN (SELECT entity_id FROM visible_followups WHERE mission_kind = 'presupuesto')
         ))
      OR (q.close_time >= period.from_time AND q.close_time < period.end_time)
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
lead_transitions AS (
  SELECT entity_id AS lead_id,
         MAX(created_at) FILTER (WHERE new_data->>'stage' = 'convertido') AS converted_at,
         MAX(created_at) FILTER (WHERE new_data->>'stage' = 'descartado') AS discarded_at,
         MAX(created_at) FILTER (WHERE new_data->>'stage' IN ('nuevo', 'contactado', 'interesado')) AS activated_at,
         MAX(created_at) FILTER (
           WHERE old_data->>'stage' IN ('descartado', 'convertido')
             AND new_data->>'stage' IN ('nuevo', 'contactado', 'interesado')
         ) AS reopened_at
    FROM audit_log
   WHERE empresa_id = $1 AND entity_table = 'crm_leads' AND action = 'crm.lead.stage_changed'
     AND old_data->>'stage' <> new_data->>'stage'
   GROUP BY entity_id
),
legacy_lead_events AS (
  -- Before stage auditing, a discard with a reason and contacts that reopened a
  -- prospect were recorded only in CRM activities.
  SELECT lead_id,
         MAX(occurred_at) FILTER (
           WHERE outcome = 'no_interesado' AND next_followup IS NULL AND NULLIF(BTRIM(notes), '') IS NOT NULL
         ) AS discarded_at,
         MAX(occurred_at) FILTER (WHERE outcome IN ('interesado', 'pedido_probable')) AS active_contact_at
    FROM crm_sales_activities
   WHERE empresa_id = $1 AND lead_id IS NOT NULL AND activity_type = 'seguimiento' AND source_bucket = 'lead'
   GROUP BY lead_id
),
pipeline_leads AS (
  SELECT l.*, event.stage_time, closure.close_time,
         GREATEST(transition.reopened_at,
           CASE WHEN legacy.active_contact_at > legacy.discarded_at THEN legacy.active_contact_at END
         ) AS reopened_at
    FROM crm_leads l
    CROSS JOIN period
    LEFT JOIN lead_transitions transition ON transition.lead_id = l.id::text
    LEFT JOIN legacy_lead_events legacy ON legacy.lead_id = l.id
    CROSS JOIN LATERAL (
      SELECT COALESCE(GREATEST(transition.activated_at, legacy.active_contact_at), '-infinity'::timestamptz) AS active_since
    ) cycle
    CROSS JOIN LATERAL (
      SELECT CASE
               WHEN l.stage = 'convertido' AND transition.converted_at > cycle.active_since THEN transition.converted_at
               WHEN l.stage = 'descartado' AND transition.discarded_at > cycle.active_since THEN transition.discarded_at
               WHEN l.stage = 'descartado' AND legacy.discarded_at > cycle.active_since THEN legacy.discarded_at
               WHEN l.stage = 'nuevo' THEN COALESCE(transition.activated_at, l.created_at)
               WHEN l.stage IN ('contactado', 'interesado') THEN transition.activated_at
             END AS stage_time
    ) event
    CROSS JOIN LATERAL (
      SELECT CASE WHEN l.stage IN ('descartado', 'convertido') THEN COALESCE(event.stage_time, l.updated_at) END AS close_time
    ) closure
   WHERE l.empresa_id = $1
     AND ${LEAD_ACCESS_SQL}
     AND (l.stage IN (${ACTIVE_LEAD_STAGES.map((stage) => `'${stage}'`).join(", ")})
          OR (closure.close_time >= period.from_time AND closure.close_time < period.end_time))
),
signals AS (
  SELECT 'lead' AS source, l.id, NULL::text AS document_number, NULL::uuid AS client_id,
         l.converted_client_id, NULL::uuid AS related_quote_id, l.name AS account_name, l.phone, l.email,
         l.stage::text AS lead_stage, NULL::text AS quote_status, NULL::date AS quote_expires_on, NULL::numeric AS amount,
         l.created_at, l.stage_time, l.close_time,
         NULL::date AS sale_date, l.next_followup AS stored_followup, l.updated_at,
         NULLIF(BTRIM(l.assigned_seller), '') AS lead_seller_name, NULL::uuid AS document_seller_id,
         NULL::text AS document_seller_name,
         l.stage_time IS NOT NULL AS reliable_stage_date, l.reopened_at
    FROM pipeline_leads l
  UNION ALL
  SELECT 'quote', q.id, q.quote_number, q.client_id, NULL, NULL, q.client_name, q.client_phone, NULL,
         NULL, q.status::text, q.expires_on, q.total_amount,
         q.created_at, COALESCE(q.close_time, q.created_at), q.close_time, NULL, NULL, NULL, NULL,
         COALESCE(q.seller_id, q.created_by_profile_id), NULL,
         CASE WHEN q.status = 'pendiente' THEN q.created_at IS NOT NULL
              ELSE q.close_time IS NOT NULL AND (q.status = 'aceptada' OR q.rejected_at IS NOT NULL)
         END, NULL
    FROM pipeline_quotes q
  UNION ALL
  SELECT 'sale', s.id, s.sale_number, s.client_id, NULL, link.quote_id, s.client_name, NULL, NULL,
         NULL, NULL, NULL, s.total_amount, s.created_at, NULL, NULL, s.sale_date, NULL, NULL, NULL,
         s.seller_id, NULLIF(BTRIM(s.seller_name), ''), s.sale_date IS NOT NULL, NULL
    FROM pipeline_sales s
    LEFT JOIN quote_sale_links link ON link.sale_id = s.id
),
event_targets AS (
  SELECT source, id, reopened_at FROM signals WHERE source IN ('lead', 'quote')
  UNION
  SELECT 'customer', COALESCE(client_id, converted_client_id), NULL
    FROM signals
   WHERE COALESCE(client_id, converted_client_id) IS NOT NULL
     AND ($2::uuid[] IS NULL OR COALESCE(client_id, converted_client_id) = ANY($2))
),
contact_events AS (
  SELECT target.source, target.id AS entity_id, a.id AS event_id, a.occurred_at AS event_time, a.next_followup
    FROM crm_sales_activities a
    JOIN event_targets target ON (target.source = 'lead' AND target.id = a.lead_id)
                              OR (target.source = 'customer' AND target.id = a.customer_id)
   WHERE a.empresa_id = $1 AND ($2::uuid[] IS NULL OR a.seller_id = $3)
     AND (target.reopened_at IS NULL OR a.occurred_at >= target.reopened_at)
),
latest_lead_contact AS (
  SELECT entity_id, MAX(event_time) AS contacted_at
    FROM contact_events
   WHERE source = 'lead'
   GROUP BY entity_id
),
followup_events AS (
  SELECT source, entity_id, event_id, event_time, next_followup FROM contact_events
  UNION ALL
  SELECT target.source, target.id, m.id, m.completed_at, m.next_followup_on
    FROM visible_followups m
    JOIN event_targets target ON target.id = m.entity_id
     AND m.mission_kind = CASE target.source WHEN 'quote' THEN 'presupuesto' WHEN 'customer' THEN 'cliente' ELSE 'lead' END
   WHERE target.reopened_at IS NULL OR m.completed_at >= target.reopened_at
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
       COALESCE(NULLIF(BTRIM(s.phone), ''), CASE WHEN $2::uuid[] IS NULL OR c.id = ANY($2) THEN c.phone END) AS phone,
       COALESCE(NULLIF(BTRIM(s.email), ''), CASE WHEN $2::uuid[] IS NULL OR c.id = ANY($2) THEN c.email END) AS email,
       s.lead_stage, s.quote_status, s.quote_expires_on::text, s.amount::text,
       (s.created_at AT TIME ZONE '${BUSINESS_TIME_ZONE}')::text AS created_at,
       COALESCE(s.sale_date, (GREATEST(s.stage_time, CASE WHEN s.lead_stage IN ('contactado', 'interesado') THEN lead_contact.contacted_at END)
         AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date)::text AS stage_changed_at,
       COALESCE(s.sale_date, (s.close_time AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date)::text AS closed_at,
       (CASE
         WHEN s.stored_followup IS NOT NULL AND (entity_event.event_time IS NULL OR s.updated_at > entity_event.event_time)
           THEN s.stored_followup
         WHEN s.source = 'lead' THEN COALESCE(entity_event.next_followup, s.stored_followup)
         ELSE COALESCE(entity_event.next_followup, customer_event.next_followup)
       END)::text AS next_followup_on,
       s.source = 'quote' AND entity_event.next_followup IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM visible_sales purchase
          WHERE purchase.client_id = s.client_id AND purchase.created_at > entity_event.event_time
       ) AS resumed_quote,
       COALESCE(c.origin_seller_id, owner_alias.id)::text AS client_owner_id,
       COALESCE(owner.name, NULLIF(BTRIM(c.seller_name), '')) AS client_owner_name,
       lead_seller.id::text AS lead_seller_id, COALESCE(lead_seller.name, s.lead_seller_name) AS lead_seller_name,
       COALESCE(s.document_seller_id, document_alias.id)::text AS document_seller_id,
       COALESCE(document_seller.name, s.document_seller_name) AS document_seller_name,
       s.source = 'lead' AND UPPER(s.lead_seller_name) = ANY($4::text[]) AS manageable_lead,
       CASE WHEN $2::uuid[] IS NULL OR c.id = ANY($2) THEN c.id::text END AS accessible_customer_id,
       (COALESCE(s.reliable_stage_date, false)
        OR (s.lead_stage IS NOT NULL AND s.lead_stage IN ('contactado', 'interesado') AND lead_contact.contacted_at IS NOT NULL)) AS reliable_stage_date
  FROM signals s
  LEFT JOIN clients c ON c.id = COALESCE(s.client_id, s.converted_client_id) AND c.empresa_id = $1
  LEFT JOIN profile_aliases owner_alias ON owner_alias.alias = UPPER(BTRIM(c.seller_name))
  LEFT JOIN company_profiles owner ON owner.id = COALESCE(c.origin_seller_id, owner_alias.id)
  LEFT JOIN profile_aliases lead_alias ON lead_alias.alias = UPPER(s.lead_seller_name)
  LEFT JOIN company_profiles lead_seller ON lead_seller.id = lead_alias.id
  LEFT JOIN profile_aliases document_alias ON document_alias.alias = UPPER(s.document_seller_name)
  LEFT JOIN company_profiles document_seller ON document_seller.id = COALESCE(s.document_seller_id, document_alias.id)
  LEFT JOIN latest_lead_contact lead_contact ON s.source = 'lead' AND lead_contact.entity_id = s.id
  LEFT JOIN latest_followup entity_event ON entity_event.source = s.source AND entity_event.entity_id = s.id
  LEFT JOIN latest_followup customer_event ON customer_event.source = 'customer' AND customer_event.entity_id = s.client_id
`;

function mapSignal(row: PipelineRow): SalesPipelineSignal {
  const id = encodeURIComponent(row.id);
  const number = row.document_number?.trim() || null;
  const href = row.source === "sale" ? `/sales/${id}` : `/crm/oportunidades/${row.source}/${id}`;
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
    resumedQuote: row.resumed_quote,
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

function matchesFilters(opportunity: SalesPipelineOpportunity, filters: SalesPipelineFilters, query: string) {
  const documents = [opportunity.primary, ...opportunity.related];
  if (filters.source && !documents.some((document) => document.source === filters.source)) return false;
  return !query || normalizeProspectText(opportunity.responsibleName).includes(query) || documents.some((document) =>
    [document.accountName, document.documentNumber, document.phone, document.email]
      .some((field) => normalizeProspectText(field).includes(query)));
}

async function pipelineAccess(session: AuthSession) {
  if (!(await sessionCanUseCrm(session))) throw new ApiError(403, "Sin permiso para consultar el CRM");
  const global = isFullAccessRole(session.role) || await sessionAllows(session, [CUSTOMERS_ALL_READ_PERMISSION]);
  const portfolio = global ? null : (await customerAccessIds(session) ?? []);
  return { global, params: [session.companyId, portfolio, session.userId, sellerCandidates(session)] };
}

export async function getSalesPipeline(session: AuthSession, input: SalesPipelineFilters): Promise<SalesPipelineResult> {
  const { global, params } = await pipelineAccess(session);
  const canReadSales = await sessionAllows(session, [SALES_READ_PERMISSION]);
  const today = localDateIso();
  const filters = normalizeSalesPipelineFilters(input, today);
  if (!global) delete filters.sellerId;

  const { rows } = await queryWithCompanyContext<PipelineRow>(
    session.companyId,
    PIPELINE_SQL,
    [...params, filters.from, filters.to, canReadSales, today],
    { cache: false },
  );
  const { opportunities, metrics, sellers, conversionDetails } = buildSalesPipeline(rows.map(mapSignal), {
    from: filters.from, to: filters.to, today, sellerId: filters.sellerId,
  });
  const query = normalizeProspectText(filters.query);
  const matching = opportunities.filter((opportunity) => matchesFilters(opportunity, filters, query));
  const stageTotals: SalesPipelineResult["stageTotals"] = {};
  for (const { stage, value } of matching) {
    const total = stageTotals[stage] ??= { count: 0, amount: 0 };
    total.count += 1;
    total.amount += value ?? 0;
  }

  return {
    filters,
    opportunities: matching.filter(({ stage }) => !filters.stage || stage === filters.stage),
    stageTotals,
    conversionDetails,
    metrics,
    sellers: global ? sellers : [],
    canFilterBySeller: global,
    manageableLeadIds: rows.filter((row) => row.manageable_lead).map((row) => row.id),
    accessibleCustomerIds: [...new Set(rows.flatMap((row) => row.accessible_customer_id ? [row.accessible_customer_id] : []))],
  };
}

type SourceDocumentRow = {
  account_name: string;
  phone: string | null;
  document_number: string | null;
  stage: string;
  seller: string | null;
  amount: string | null;
};

export async function getSalesPipelineDocument(session: AuthSession, source: string, id: string) {
  if (source !== "quote" && source !== "lead") return null;
  try {
    uuidParam(id);
  } catch {
    return null;
  }

  const { params } = await pipelineAccess(session);
  const { rows: [row] } = await queryWithCompanyContext<SourceDocumentRow>(
    session.companyId,
    `WITH quote_rejections AS (
       ${QUOTE_REJECTIONS_SQL}
     )
     SELECT COALESCE(NULLIF(BTRIM(q.client_name), ''), c.display_name, c.legal_name, 'Sin nombre') AS account_name,
            NULL::text AS phone, q.quote_number AS document_number, ${QUOTE_STATUS_SQL} AS stage,
            NULL::text AS seller, q.total_amount::text AS amount
       FROM quotes q
       LEFT JOIN quote_rejections rejection ON rejection.quote_id = q.id
       LEFT JOIN clients c ON c.id = q.client_id AND c.empresa_id = q.empresa_id
      WHERE $6 = 'quote' AND q.empresa_id = $1 AND q.id = $5::uuid AND ${QUOTE_ACCESS_SQL}
      UNION ALL
     SELECT l.name, l.phone, NULL, l.stage::text, l.assigned_seller, NULL
       FROM crm_leads l
      WHERE $6 = 'lead' AND l.empresa_id = $1 AND l.id = $5::uuid AND ${LEAD_ACCESS_SQL}`,
    [...params, id, source],
    { cache: false },
  );
  return row ? {
    source,
    accountName: row.account_name,
    phone: row.phone,
    number: row.document_number,
    stage: row.stage,
    seller: row.seller,
    amount: row.amount === null ? null : Number(row.amount),
  } : null;
}
