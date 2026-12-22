import { ApiError } from "@/lib/api-response";
import { createCustomerWithClient } from "@/lib/catalog-management";
import { sellerCandidates } from "@/lib/crm";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import {
  ACTIVE_LEAD_STAGES,
  assertValidLeadBusinessSegment,
  leadToCustomerInput,
  leadStageAfterContact,
  normalizeLeadStage,
  type Lead,
  type LeadInput,
  type LeadContactOutcome,
  type LeadStage,
} from "@/lib/leads-domain";
import type { AuthSession } from "@/lib/auth";
import { localDateIso } from "@/lib/timezone";
import type { PoolClient } from "pg";

type LeadRow = {
  id: string;
  name: string;
  phone: string;
  email: string;
  locality: string;
  source: string;
  stage: string;
  next_followup: string | null;
  notes: string;
  assigned_seller: string;
  converted_client_id: string | null;
  created_at: string;
  business_segment: string;
};

const LEAD_COLUMNS = `
  id::text AS id, name, COALESCE(phone,'') AS phone, COALESCE(email,'') AS email,
  COALESCE(locality,'') AS locality, COALESCE(source,'') AS source, stage,
  next_followup::text AS next_followup, COALESCE(notes,'') AS notes,
  COALESCE(assigned_seller,'') AS assigned_seller,
  converted_client_id::text AS converted_client_id, created_at::text AS created_at,
  COALESCE(business_segment,'') AS business_segment
`;

function mapLead(row: LeadRow): Lead {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ?? "",
    email: row.email ?? "",
    locality: row.locality ?? "",
    source: row.source ?? "",
    stage: normalizeLeadStage(row.stage),
    nextFollowup: row.next_followup,
    notes: row.notes ?? "",
    assignedSeller: row.assigned_seller ?? "",
    convertedClientId: row.converted_client_id,
    createdAt: row.created_at,
    businessSegment: row.business_segment ?? "",
  };
}

function sellerIdentity(session: AuthSession): string {
  return (session.displayName || session.username || "").trim();
}

export type VendorLeadsResult = {
  active: Record<string, Lead[]>;
  closed: Lead[];
  counts: Record<LeadStage, number>;
};

export type LeadFollowupAgendaItem = Lead & {
  contactedToday: boolean;
  lastContactAt: string | null;
};

type LeadAgendaRow = LeadRow & {
  contacted_today: boolean;
  last_contact_at: string | null;
};

export async function getLeadFollowupAgenda(
  session: AuthSession,
  options: { limit?: number | null } = {},
): Promise<LeadFollowupAgendaItem[]> {
  const candidates = sellerCandidates(session);
  const today = localDateIso();
  const limit = options.limit === undefined ? 10 : options.limit;
  const limitClause = limit === null ? "" : " LIMIT $5";
  const rows = await queryWithCompanyContext<LeadAgendaRow>(
    session.companyId,
    `WITH contacted_today AS (
       SELECT DISTINCT ON (lead_id) lead_id, occurred_at
         FROM crm_sales_activities
        WHERE empresa_id = $1 AND seller_id = $2::uuid AND lead_id IS NOT NULL
          AND occurred_at >= ($4::date::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
        ORDER BY lead_id, occurred_at DESC
     )
     SELECT l.id::text AS id, l.name, COALESCE(l.phone,'') AS phone, COALESCE(l.email,'') AS email,
            COALESCE(l.locality,'') AS locality, COALESCE(l.source,'') AS source, l.stage,
            l.next_followup::text AS next_followup, COALESCE(l.notes,'') AS notes,
            COALESCE(l.assigned_seller,'') AS assigned_seller,
            l.converted_client_id::text AS converted_client_id, l.created_at::text AS created_at,
            (ct.lead_id IS NOT NULL) AS contacted_today,
            ct.occurred_at::text AS last_contact_at, COALESCE(l.business_segment,'') AS business_segment
       FROM crm_leads l
       LEFT JOIN contacted_today ct ON ct.lead_id = l.id
      WHERE l.empresa_id = $1
        AND UPPER(BTRIM(COALESCE(l.assigned_seller,''))) = ANY($3::text[])
        AND l.stage IN ('nuevo', 'contactado', 'interesado')
        AND (l.next_followup IS NULL OR l.next_followup <= $4::date)
      ORDER BY COALESCE(l.next_followup, l.created_at::date), l.created_at, l.id${limitClause}`,
    limit === null
      ? [session.companyId, session.userId, candidates, today]
      : [session.companyId, session.userId, candidates, today, limit],
    { cache: false },
  );
  return rows.rows.map((row) => ({
    ...mapLead(row),
    contactedToday: row.contacted_today,
    lastContactAt: row.last_contact_at,
  }));
}

export async function getVendorLeads(
  session: AuthSession,
): Promise<VendorLeadsResult> {
  const candidates = sellerCandidates(session);
  const rows = (
    await queryWithCompanyContext<LeadRow>(
      session.companyId,
      `SELECT ${LEAD_COLUMNS}
         FROM crm_leads
        WHERE empresa_id = $1 AND UPPER(BTRIM(COALESCE(assigned_seller,''))) = ANY($2::text[])
        ORDER BY next_followup NULLS LAST, created_at DESC`,
      [session.companyId, candidates],
    )
  ).rows.map(mapLead);

  const active: Record<string, Lead[]> = {
    nuevo: [],
    contactado: [],
    interesado: [],
  };
  const closed: Lead[] = [];
  const counts: Record<LeadStage, number> = {
    nuevo: 0,
    contactado: 0,
    interesado: 0,
    convertido: 0,
    descartado: 0,
  };
  for (const lead of rows) {
    counts[lead.stage] += 1;
    if ((ACTIVE_LEAD_STAGES as readonly string[]).includes(lead.stage)) {
      active[lead.stage]!.push(lead);
    } else {
      closed.push(lead);
    }
  }
  return { active, closed, counts };
}

async function getScopedLead(
  session: AuthSession,
  id: string,
  client: PoolClient,
): Promise<Lead> {
  const candidates = sellerCandidates(session);
  const row = (
    await client.query<LeadRow>(
      `SELECT ${LEAD_COLUMNS}
         FROM crm_leads
        WHERE id = $1::uuid AND empresa_id = $2
          AND UPPER(BTRIM(COALESCE(assigned_seller,''))) = ANY($3::text[])
        LIMIT 1 FOR UPDATE`,
      [id, session.companyId, candidates],
    )
  ).rows[0];
  if (!row) throw new ApiError(404, "Lead no encontrado");
  return mapLead(row);
}

export async function createLead(
  session: AuthSession,
  input: LeadInput,
): Promise<{ id: string }> {
  return withCompanyContext(session.companyId, (client) =>
    createLeadWithClient(session, input, client),
  );
}

const LEAD_INSERT_SQL = `INSERT INTO crm_leads
  (empresa_id, assigned_seller, name, phone, email, locality, source, stage, next_followup, notes, created_by, business_segment)
 VALUES ($1, $2, $3, $4, $5, $6, $7, 'nuevo', $8, $9, $10, NULLIF($11,''))
 RETURNING id::text AS id`;

function leadInsertParams(
  session: AuthSession,
  input: LeadInput,
  automaticFollowup: Date,
  assignedSeller?: string,
) {
  return [
    session.companyId,
    assignedSeller ?? sellerIdentity(session),
    input.name,
    input.phone,
    input.email,
    input.locality,
    input.source,
    input.nextFollowup ?? localDateIso(automaticFollowup),
    input.notes,
    session.username,
    input.businessSegment,
  ];
}

export async function createLeadWithClient(
  session: AuthSession,
  input: LeadInput,
  client: PoolClient,
  assignedSeller?: string,
): Promise<{ id: string }> {
  assertValidLeadBusinessSegment(input.businessSegment);
  await client.query('SELECT pg_advisory_xact_lock($1::bigint)',[9_871_000_000+session.companyId]);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `crm-lead-create:${session.companyId}`,
  ]);
  const automaticFollowup = new Date(`${localDateIso()}T12:00:00-03:00`);
  automaticFollowup.setDate(automaticFollowup.getDate() + 3);
  const result = await client.query<{ id: string }>(
    LEAD_INSERT_SQL,
    leadInsertParams(session, input, automaticFollowup, assignedSeller),
  );
  return { id: result.rows[0]!.id };
}

export type LeadDuplicate = Pick<
  Lead,
  "id" | "name" | "phone" | "email" | "stage"
>;

export async function findLeadDuplicatesWithClient(
  session: AuthSession,
  input: Pick<LeadInput, "name" | "phone" | "email">,
  client: PoolClient,
): Promise<LeadDuplicate[]> {
  const phone = input.phone.replace(/\D/g, "");
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().toLowerCase().replace(/\s+/g, " ");
  const result = await client.query<
    Pick<LeadRow, "id" | "name" | "phone" | "email" | "stage">
  >(
    `SELECT id::text, name, COALESCE(phone,'') AS phone, COALESCE(email,'') AS email, stage
       FROM crm_leads
      WHERE empresa_id = $1
        AND (
          ($2 <> '' AND regexp_replace(COALESCE(phone,''), '\\D', '', 'g') = $2)
          OR ($3 <> '' AND lower(btrim(COALESCE(email,''))) = $3)
          OR ($4 <> '' AND lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = $4)
        )
      ORDER BY created_at DESC
      LIMIT 10`,
    [session.companyId, phone, email, name],
  );
  return result.rows.map((row) => ({
    ...row,
    stage: normalizeLeadStage(row.stage),
  }));
}

async function recordLeadStageChange(
  session: AuthSession,
  lead: Lead,
  nextStage: LeadStage,
  client: PoolClient,
) {
  if (lead.stage === nextStage) return;
  await client.query(
    `INSERT INTO audit_log (empresa_id, actor_id, action, entity_table, entity_id, old_data, new_data, created_at)
     SELECT $1, $2::uuid, 'crm.lead.stage_changed', 'crm_leads', id::text,
            jsonb_build_object('stage', $4::text), jsonb_build_object('stage', $5::text), updated_at
       FROM crm_leads WHERE empresa_id = $1 AND id = $3::uuid`,
    [session.companyId, session.userId, lead.id, lead.stage, nextStage],
  );
}

export async function moveLeadStage(
  session: AuthSession,
  id: string,
  stage: LeadStage,
): Promise<void> {
  const allowed =
    (ACTIVE_LEAD_STAGES as readonly string[]).includes(stage) ||
    stage === "descartado";
  if (!allowed) throw new ApiError(400, "Etapa inválida");
  await withCompanyContext(session.companyId, async (client) => {
    const lead = await getScopedLead(session, id, client);
    if (lead.stage === stage) return;
    await client.query(
      `UPDATE crm_leads
          SET stage = $1, updated_at = statement_timestamp(),
              next_followup = CASE WHEN stage IN ('descartado', 'convertido') THEN NULL ELSE next_followup END
        WHERE id = $2::uuid AND empresa_id = $3`,
      [stage, id, session.companyId],
    );
    await recordLeadStageChange(session, lead, stage, client);
  });
}

export async function discardLead(
  session: AuthSession,
  id: string,
  reason?: string,
): Promise<void> {
  if (reason === undefined) return moveLeadStage(session, id, "descartado");

  await withCompanyContext(session.companyId, async (client) => {
    const lead = await getScopedLead(session, id, client);
    if (lead.stage === "descartado") return;
    if (lead.stage === "convertido") throw new ApiError(409, "El prospecto ya fue convertido");

    await client.query(
      `UPDATE crm_leads
          SET stage = 'descartado', next_followup = NULL, updated_at = statement_timestamp()
        WHERE id = $1::uuid AND empresa_id = $2`,
      [id, session.companyId],
    );
    await client.query(
      `INSERT INTO crm_sales_activities
         (empresa_id, seller_id, lead_id, activity_type, outcome, source_bucket, notes, occurred_at)
       VALUES ($1, $2::uuid, $3::uuid, 'seguimiento', 'no_interesado', 'lead', $4, statement_timestamp())`,
      [session.companyId, session.userId, id, reason],
    );
    await recordLeadStageChange(session, lead, "descartado", client);
  });
}

export async function recordLeadContact(
  session: AuthSession,
  id: string,
  nextFollowup: string,
  notes: string,
  outcome: LeadContactOutcome,
): Promise<void> {
  await withCompanyContext(session.companyId, async (client) => {
    const lead = await getScopedLead(session, id, client);
    const nextStage = leadStageAfterContact(lead.stage, outcome);
    await client.query(
      `WITH updated AS (
       UPDATE crm_leads
          SET stage = $6,
              next_followup = $1::date,
              notes = CASE WHEN $2 = '' THEN notes ELSE CONCAT_WS(E'\\n', NULLIF(notes, ''), $2) END,
              updated_at = statement_timestamp()
        WHERE id = $3::uuid AND empresa_id = $4
        RETURNING id, updated_at
     )
     INSERT INTO crm_sales_activities
       (empresa_id, seller_id, lead_id, activity_type, outcome, source_bucket, notes, next_followup, occurred_at)
     SELECT $4, $5::uuid, id, 'seguimiento', $7, 'lead', $2, $1::date, updated_at
       FROM updated`,
      [
        nextFollowup,
        notes,
        id,
        session.companyId,
        session.userId,
        nextStage,
        outcome,
      ],
    );
    await recordLeadStageChange(session, lead, nextStage, client);
  });
}

export async function scheduleLeadReminder(
  session: AuthSession,
  id: string,
  nextFollowup: string,
  notes: string,
): Promise<void> {
  await withCompanyContext(session.companyId, async (client) => {
    await getScopedLead(session, id, client);
    await client.query(
      `UPDATE crm_leads
        SET next_followup = $1::date,
            notes = CASE WHEN $2 = '' THEN notes ELSE CONCAT_WS(E'\\n', NULLIF(notes, ''), $2) END,
            -- Legacy closed leads rely on this timestamp for their approximate closing day.
            updated_at = CASE WHEN stage IN ('convertido', 'descartado') THEN updated_at ELSE now() END
      WHERE id = $3::uuid AND empresa_id = $4`,
      [nextFollowup, notes, id, session.companyId],
    );
  });
}

export async function convertLeadToClient(
  session: AuthSession,
  id: string,
  receiptType: string,
): Promise<{ clientId: string }> {
  return withCompanyContext(session.companyId, async (tx) => {
    const lead = await getScopedLead(session, id, tx);
    if (lead.stage === "convertido" && lead.convertedClientId)
      return { clientId: lead.convertedClientId };
    const customer = await createCustomerWithClient(
      session.companyId,
      leadToCustomerInput(lead, receiptType),
      tx,
    );
    await tx.query(
      `UPDATE crm_leads SET stage='convertido',converted_client_id=$1::uuid,updated_at=statement_timestamp() WHERE id=$2::uuid AND empresa_id=$3`,
      [customer.id, id, session.companyId],
    );
    await recordLeadStageChange(session, lead, "convertido", tx);
    return { clientId: customer.id };
  });
}
