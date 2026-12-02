import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import {
  isInactiveProspect,
  mergeProspectCandidates,
  type MergedProspectCandidate,
  type ProspectCandidateInput,
  type ProspectSourceType,
} from "@/lib/prospect-base-domain";
import { localDateIso } from "@/lib/timezone";

export type ProspectExclusionReason = "already_customer" | "service_rejected";

export type SharedProspect = MergedProspectCandidate & {
  contacted: boolean;
  contactedBy: string;
  contactedAt: string | null;
  sharedNotes: string;
};

export type SharedProspectBase = {
  roundId: string;
  roundNumber: number;
  prospects: SharedProspect[];
  pendingCount: number;
  contactedCount: number;
};

type CandidateRow = {
  source_key: string;
  source_type: ProspectSourceType;
  name: string;
  phone: string;
  email: string;
  address: string;
  locality: string;
  business_segment: string;
  notes: string;
  last_purchase_at: string | null;
  quote_count: string;
  last_quote_at: string | null;
  last_quote_amount: string | null;
  last_quote_status: string;
  href: string;
};

type RoundRow = { id: string; round_number: number };
type ContactRow = { prospect_key: string; contacted_by_name: string; contacted_at: string };
type StateRow = {
  prospect_key: string;
  notes: string;
  excluded_reason: ProspectExclusionReason | null;
  excluded_at: string | null;
  restored_at: string | null;
};

export const PROSPECT_CANDIDATES_SQL = `
WITH delivered_sales AS (
  SELECT s.client_id, MAX(s.sale_date)::text AS last_purchase_at
    FROM sales s
   WHERE s.empresa_id = $1
     AND s.client_id IS NOT NULL
     AND s.order_status = 'entregado'
   GROUP BY s.client_id
), client_quotes AS (
  SELECT q.client_id,
         COUNT(*)::text AS quote_count,
         MAX(q.created_at)::text AS last_quote_at,
         (ARRAY_AGG(q.total_amount ORDER BY q.created_at DESC))[1]::text AS last_quote_amount,
         (ARRAY_AGG(q.status ORDER BY q.created_at DESC))[1] AS last_quote_status
    FROM quotes q
   WHERE q.empresa_id = $1 AND q.client_id IS NOT NULL
   GROUP BY q.client_id
)
SELECT 'client:' || c.id::text AS source_key, 'client'::text AS source_type,
       c.display_name AS name, COALESCE(c.phone,'') AS phone, COALESCE(c.email,'') AS email,
       COALESCE(c.address,'') AS address, COALESCE(c.locality,'') AS locality,
       COALESCE(c.business_segment, c.business_segment_suggested, '') AS business_segment,
       COALESCE(c.notes,'') AS notes, ds.last_purchase_at,
       COALESCE(cq.quote_count,'0') AS quote_count, cq.last_quote_at, cq.last_quote_amount,
       COALESCE(cq.last_quote_status,'') AS last_quote_status, '/customers/' || c.id::text AS href
  FROM clients c
  LEFT JOIN delivered_sales ds ON ds.client_id = c.id
  LEFT JOIN client_quotes cq ON cq.client_id = c.id
 WHERE c.empresa_id = $1
   AND (ds.last_purchase_at IS NULL OR ds.last_purchase_at::date < CURRENT_DATE - INTERVAL '90 days')
UNION ALL
SELECT 'lead:' || l.id::text, 'lead', l.name, COALESCE(l.phone,''), COALESCE(l.email,''),
       COALESCE(l.address,''), COALESCE(l.locality,''), COALESCE(l.business_segment,''),
       COALESCE(l.notes,''), NULL, '0', NULL, NULL, '', '/crm/leads'
  FROM crm_leads l
 WHERE l.empresa_id = $1 AND l.converted_client_id IS NULL AND l.stage IN ('nuevo','contactado','interesado')
UNION ALL
SELECT 'quote:' || q.id::text, 'quote', q.client_name, COALESCE(q.client_phone,''), '',
       COALESCE(q.client_address,''), '', '', COALESCE(q.notes,''), NULL, '1', q.created_at::text,
       q.total_amount::text, q.status, '/quotes/' || q.id::text || '/edit'
  FROM quotes q
 WHERE q.empresa_id = $1 AND q.client_id IS NULL AND q.status NOT IN ('aprobado','rechazado','anulado')
UNION ALL
SELECT 'storefront:' || scs.id::text, 'storefront',
       COALESCE(NULLIF(BTRIM(scs.business_name),''), NULLIF(BTRIM(scs.contact_name),''), 'Prospecto de tienda'),
       COALESCE(scs.contact_phone,''), COALESCE(scs.contact_email,''), COALESCE(scs.delivery_address,''), '',
       COALESCE(scs.business_type,''), 'Checkout de ' || scs.channel, NULL, '0', NULL, NULL, '',
       '/store-insights'
  FROM storefront_checkout_sessions scs
 WHERE scs.empresa_id = $1 AND scs.status IN ('iniciada','en_progreso')
   AND (BTRIM(scs.contact_phone) <> '' OR BTRIM(scs.contact_email) <> '' OR BTRIM(scs.business_name) <> '')
`;

function mapCandidate(row: CandidateRow): ProspectCandidateInput {
  return {
    sourceKey: row.source_key,
    sourceType: row.source_type,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    locality: row.locality,
    businessSegment: row.business_segment,
    notes: row.notes,
    lastPurchaseAt: row.last_purchase_at,
    quoteCount: Number(row.quote_count || 0),
    lastQuoteAt: row.last_quote_at,
    lastQuoteAmount: row.last_quote_amount === null ? null : Number(row.last_quote_amount),
    lastQuoteStatus: row.last_quote_status,
    href: row.href,
  };
}

async function loadCandidates(client: PoolClient, companyId: number) {
  const rows = await client.query<CandidateRow>(PROSPECT_CANDIDATES_SQL, [companyId]);
  return mergeProspectCandidates(rows.rows.map(mapCandidate));
}

async function ensureOpenRound(client: PoolClient, companyId: number, userId?: string): Promise<RoundRow> {
  const existing = await client.query<RoundRow>(
    `SELECT id::text, round_number FROM crm_prospect_rounds
      WHERE empresa_id = $1 AND status = 'open' ORDER BY round_number DESC LIMIT 1 FOR UPDATE`,
    [companyId],
  );
  if (existing.rows[0]) return existing.rows[0];
  const created = await client.query<RoundRow>(
    `INSERT INTO crm_prospect_rounds (empresa_id, round_number, status, created_by)
     VALUES ($1, COALESCE((SELECT MAX(round_number) + 1 FROM crm_prospect_rounds WHERE empresa_id = $1), 1), 'open', $2::uuid)
     RETURNING id::text, round_number`,
    [companyId, userId ?? null],
  );
  return created.rows[0]!;
}

function exclusionIsActive(candidate: MergedProspectCandidate, state: StateRow): boolean {
  if (!state.excluded_reason || !state.excluded_at) return false;
  if (state.restored_at && Date.parse(state.restored_at) >= Date.parse(state.excluded_at)) return false;
  if (state.excluded_reason === "service_rejected") return true;
  return !candidate.lastPurchaseAt || Date.parse(candidate.lastPurchaseAt) <= Date.parse(state.excluded_at);
}

function statesForCandidate(candidate: MergedProspectCandidate, states: Map<string, StateRow>) {
  return candidate.sourceKeys.map((key) => states.get(key)).filter((state): state is StateRow => Boolean(state));
}

function visibleCandidates(candidates: MergedProspectCandidate[], states: Map<string, StateRow>) {
  return candidates.filter((candidate) => !statesForCandidate(candidate, states).some((state) => exclusionIsActive(candidate, state)));
}

async function loadRoundData(client: PoolClient, companyId: number, roundId: string) {
  const [contacts, states] = await Promise.all([
    client.query<ContactRow>(
      `SELECT prospect_key, contacted_by_name, contacted_at::text
         FROM crm_prospect_contacts WHERE empresa_id = $1 AND round_id = $2::uuid`,
      [companyId, roundId],
    ),
    client.query<StateRow>(
      `SELECT prospect_key, notes, excluded_reason, excluded_at::text, restored_at::text
         FROM crm_prospect_states WHERE empresa_id = $1`,
      [companyId],
    ),
  ]);
  return {
    contacts: new Map(contacts.rows.map((row) => [row.prospect_key, row])),
    states: new Map(states.rows.map((row) => [row.prospect_key, row])),
  };
}

export async function getSharedProspectBase(session: AuthSession): Promise<SharedProspectBase> {
  return withCompanyContext(session.companyId, async (client) => {
    const round = await ensureOpenRound(client, session.companyId, session.userId);
    const [candidates, roundData] = await Promise.all([
      loadCandidates(client, session.companyId),
      loadRoundData(client, session.companyId, round.id),
    ]);
    const prospects = visibleCandidates(candidates, roundData.states).map<SharedProspect>((candidate) => {
      const contacts = candidate.sourceKeys
        .map((key) => roundData.contacts.get(key))
        .filter((contact): contact is ContactRow => Boolean(contact))
        .sort((a, b) => Date.parse(b.contacted_at) - Date.parse(a.contacted_at));
      const sharedNotes = statesForCandidate(candidate, roundData.states).map((state) => state.notes.trim()).filter(Boolean).join("\n");
      return {
        ...candidate,
        contacted: contacts.length > 0,
        contactedBy: contacts[0]?.contacted_by_name ?? "",
        contactedAt: contacts[0]?.contacted_at ?? null,
        sharedNotes,
      };
    });
    prospects.sort((a, b) => {
      if (a.contacted !== b.contacted) return a.contacted ? 1 : -1;
      if (a.contacted && b.contacted) return Date.parse(b.contactedAt ?? "") - Date.parse(a.contactedAt ?? "");
      if (!a.lastPurchaseAt && b.lastPurchaseAt) return -1;
      if (a.lastPurchaseAt && !b.lastPurchaseAt) return 1;
      const byPurchase = String(a.lastPurchaseAt ?? "").localeCompare(String(b.lastPurchaseAt ?? ""));
      return byPurchase || a.name.localeCompare(b.name, "es");
    });
    return {
      roundId: round.id,
      roundNumber: round.round_number,
      prospects,
      pendingCount: prospects.filter((prospect) => !prospect.contacted).length,
      contactedCount: prospects.filter((prospect) => prospect.contacted).length,
    };
  });
}

async function requireCandidate(client: PoolClient, companyId: number, prospectKey: string) {
  const candidates = await loadCandidates(client, companyId);
  const candidate = candidates.find((item) => item.sourceKey === prospectKey || item.sourceKeys.includes(prospectKey));
  if (!candidate) throw new ApiError(404, "Prospecto no encontrado");
  return candidate;
}

export async function markProspectContacted(session: AuthSession, prospectKey: string): Promise<void> {
  if (!prospectKey || prospectKey.length > 300) throw new ApiError(400, "Prospecto inválido");
  await withCompanyContext(session.companyId, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [9_870_000_000 + session.companyId]);
    const round = await ensureOpenRound(client, session.companyId, session.userId);
    const candidate = await requireCandidate(client, session.companyId, prospectKey);
    await client.query(
      `INSERT INTO crm_prospect_contacts
         (empresa_id, round_id, prospect_key, contacted_by, contacted_by_name)
       VALUES ($1, $2::uuid, $3, $4::uuid, $5)
       ON CONFLICT (round_id, prospect_key) DO NOTHING`,
      [session.companyId, round.id, candidate.sourceKey, session.userId, session.displayName || session.username],
    );
    const [candidates, roundData] = await Promise.all([
      loadCandidates(client, session.companyId),
      loadRoundData(client, session.companyId, round.id),
    ]);
    const eligible = visibleCandidates(candidates, roundData.states);
    const allContacted = eligible.length > 0 && eligible.every((item) => item.sourceKeys.some((key) => roundData.contacts.has(key)));
    if (!allContacted) return;
    await client.query(
      `UPDATE crm_prospect_rounds SET status = 'closed', closed_at = now()
        WHERE id = $1::uuid AND empresa_id = $2 AND status = 'open'`,
      [round.id, session.companyId],
    );
    await client.query(
      `INSERT INTO crm_prospect_rounds (empresa_id, round_number, status, created_by)
       VALUES ($1, $2, 'open', $3::uuid)
       ON CONFLICT (empresa_id, round_number) DO NOTHING`,
      [session.companyId, round.round_number + 1, session.userId],
    );
  });
}

export async function updateProspectNotes(session: AuthSession, prospectKey: string, notes: string): Promise<void> {
  const cleanNotes = notes.trim().slice(0, 2000);
  await withCompanyContext(session.companyId, async (client) => {
    const candidate = await requireCandidate(client, session.companyId, prospectKey);
    await client.query(
      `INSERT INTO crm_prospect_states (empresa_id, prospect_key, notes, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (empresa_id, prospect_key) DO UPDATE
         SET notes = EXCLUDED.notes, updated_at = now()`,
      [session.companyId, candidate.sourceKey, cleanNotes],
    );
  });
}

export async function excludeProspect(
  session: AuthSession,
  prospectKey: string,
  reason: ProspectExclusionReason,
  notes = "",
): Promise<void> {
  if (!(["already_customer", "service_rejected"] as const).includes(reason)) throw new ApiError(400, "Motivo inválido");
  await withCompanyContext(session.companyId, async (client) => {
    const candidate = await requireCandidate(client, session.companyId, prospectKey);
    await client.query(
      `INSERT INTO crm_prospect_states
         (empresa_id, prospect_key, notes, excluded_reason, excluded_at, excluded_by, excluded_by_name, restored_at, restored_by, updated_at)
       VALUES ($1, $2, $3, $4, now(), $5::uuid, $6, NULL, NULL, now())
       ON CONFLICT (empresa_id, prospect_key) DO UPDATE
         SET notes = CASE WHEN EXCLUDED.notes = '' THEN crm_prospect_states.notes ELSE EXCLUDED.notes END,
             excluded_reason = EXCLUDED.excluded_reason, excluded_at = now(), excluded_by = EXCLUDED.excluded_by,
             excluded_by_name = EXCLUDED.excluded_by_name, restored_at = NULL, restored_by = NULL, updated_at = now()`,
      [session.companyId, candidate.sourceKey, notes.trim().slice(0, 2000), reason, session.userId, session.displayName || session.username],
    );
  });
}

export async function prospectBaseCounts(companyId: number) {
  const result = await queryWithCompanyContext<{ total: string }>(companyId, `SELECT COUNT(*)::text AS total FROM crm_leads WHERE empresa_id = $1`, [companyId]);
  return Number(result.rows[0]?.total ?? 0);
}
