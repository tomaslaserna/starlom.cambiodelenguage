import type { PoolClient } from "pg";
import { customerAccessNames, quoteIsAccessible } from "@/lib/customer-access";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { assertVendorOwnsClient, sellerCandidates } from "@/lib/crm";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import {
  customerRecontactReviewDays,
  type CustomerRecontactDismissalReason,
  type SalesMissionResolution,
} from "@/lib/sales-mission-resolution";
import { CUSTOMER_MISSION_LOOKUP_SQL, CUSTOMER_RECONTACT_HISTORY_SQL } from "@/lib/sales-mission-queries";
import { localDateIso } from "@/lib/timezone";

export type { CustomerRecontactDismissalReason, SalesMissionResolution } from "@/lib/sales-mission-resolution";

export type SalesMissionKind = "lead" | "cliente" | "presupuesto" | "lista";

export type SalesMissionState = {
  missionKey: string;
  lastCompletedAt: string;
  nextFollowupOn: string;
  purchaseAfterCompletion: boolean;
  resolution: SalesMissionResolution;
};

export type SalesMissionStateMap = Record<string, SalesMissionState>;

type CompleteMissionInput = {
  missionKey: string;
  kind: SalesMissionKind;
  entityId: string;
  nextFollowupOn: string;
  notes?: string;
};

type DismissCustomerRecontactInput = {
  missionKey: string;
  customerId: string;
  reason: CustomerRecontactDismissalReason;
};

type DismissQuoteRecontactInput = {
  missionKey: string;
  quoteId: string;
  reason?: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MISSION_PREFIX: Record<SalesMissionKind, string> = {
  lead: "lead",
  cliente: "client",
  presupuesto: "quote",
  lista: "price-list",
};

function maxFollowupDate(today: string) {
  const date = new Date(`${today}T12:00:00-03:00`);
  date.setDate(date.getDate() + 366);
  return localDateIso(date);
}

function minimumFollowupDate(today: string) {
  return addDays(today, 1);
}

function validateCompletion(input: CompleteMissionInput) {
  if (!UUID_PATTERN.test(input.entityId)) throw new ApiError(400, "Misión inválida");
  if (input.missionKey !== `${MISSION_PREFIX[input.kind]}-${input.entityId}`) {
    throw new ApiError(400, "La misión no coincide con su origen");
  }
  const today = localDateIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.nextFollowupOn)) {
    throw new ApiError(400, "Elegí una fecha de recontacto válida");
  }
  if (input.nextFollowupOn < minimumFollowupDate(today) || input.nextFollowupOn > maxFollowupDate(today)) {
    throw new ApiError(400, "La fecha de recontacto debe ser a partir de mañana y dentro de los próximos 366 días");
  }
  if ((input.notes ?? "").trim().length > 500) throw new ApiError(400, "La nota es demasiado larga");
}

export async function getSalesMissionStates(session: AuthSession): Promise<SalesMissionStateMap> {
  const result = await queryWithCompanyContext<{
    mission_key: string;
    completed_at: string;
    next_followup_on: string;
    purchase_after_completion: boolean;
    resolution: SalesMissionResolution;
  }>(
    session.companyId,
    `WITH latest AS (
       SELECT DISTINCT ON (mission_key)
              mission_key, empresa_id, customer_id, completed_at, next_followup_on, resolution, id
         FROM sales_mission_completions
        WHERE empresa_id = $1
          AND (mission_kind = 'cliente' OR (seller_id = $2::uuid AND mission_kind <> 'cliente'))
        ORDER BY mission_key, completed_at DESC, id DESC
     )
     SELECT latest.mission_key,
            latest.completed_at::text,
            latest.next_followup_on::text,
            latest.resolution,
            EXISTS (
              SELECT 1
                FROM sales s
               WHERE latest.customer_id IS NOT NULL
                 AND s.empresa_id = latest.empresa_id
                 AND s.client_id = latest.customer_id
                 AND s.created_at > latest.completed_at
                 AND ${canonicalSalesSourceSql("s")}
                 AND ${normalizedOrderStatusSql("s")} <> 'cancelado'
            ) AS purchase_after_completion
       FROM latest`,
    [session.companyId, session.userId],
    { cache: false },
  );

  return Object.fromEntries(result.rows.map((row) => [row.mission_key, {
    missionKey: row.mission_key,
    lastCompletedAt: row.completed_at,
    nextFollowupOn: row.next_followup_on,
    purchaseAfterCompletion: row.purchase_after_completion,
    resolution: row.resolution,
  }]));
}

function addDays(dateIso: string, days: number) {
  const date = new Date(`${dateIso}T12:00:00-03:00`);
  date.setDate(date.getDate() + days);
  return localDateIso(date);
}

export async function dismissCustomerRecontact(session: AuthSession, input: DismissCustomerRecontactInput) {
  if (!UUID_PATTERN.test(input.customerId) || input.missionKey !== `client-${input.customerId}`) {
    throw new ApiError(400, "Misión de cliente inválida");
  }
  if (input.reason !== "already_customer" && input.reason !== "service_rejected") {
    throw new ApiError(400, "Tipo de eliminación inválido");
  }
  await assertVendorOwnsClient(session, input.customerId);

  await withCompanyContext(session.companyId, async (client) => {
    const customer = await client.query<{ dates: string[] }>(
      CUSTOMER_RECONTACT_HISTORY_SQL,
      [input.customerId, session.companyId],
    );
    if (!customer.rows[0]) throw new ApiError(404, "Cliente no encontrado");

    const today = localDateIso();
    const nextFollowupOn = input.reason === "already_customer"
      ? addDays(today, customerRecontactReviewDays(customer.rows[0].dates))
      : today;
    const notes = input.reason === "already_customer"
      ? "Recontacto eliminado: el cliente ya nos compra."
      : "Recontacto eliminado: el cliente rechazó el servicio.";

    await client.query(
      `INSERT INTO sales_mission_completions
         (empresa_id, seller_id, mission_key, mission_kind, entity_id,
          customer_id, next_followup_on, notes, resolution)
       VALUES ($1, $2::uuid, $3, 'cliente', $4::uuid, $4::uuid, $5::date, $6, $7)`,
      [
        session.companyId,
        session.userId,
        input.missionKey,
        input.customerId,
        nextFollowupOn,
        notes,
        input.reason,
      ],
    );
  });
}

async function lockAccessibleQuote(
  client: PoolClient,
  session: AuthSession,
  quoteId: string,
  accessNames: string[] | null,
) {
  const { rows: [quote] } = await client.query<{
    status: string;
    clientId: string | null;
    sellerId: string | null;
    creatorProfileId: string | null;
  }>(
    `SELECT status, client_id::text AS "clientId", seller_id::text AS "sellerId",
            created_by_profile_id::text AS "creatorProfileId"
       FROM quotes
      WHERE id = $1::uuid AND empresa_id = $2
      FOR UPDATE`,
    [quoteId, session.companyId],
  );
  if (!quote) {
    if (accessNames !== null) throw new ApiError(403, "Presupuesto fuera de tu cartera asignada");
    throw new ApiError(404, "Presupuesto pendiente no encontrado");
  }
  if (accessNames !== null && !quoteIsAccessible(quote, [], session.userId)) {
    // Lock the current assignment only when it is the basis for access.
    const assignedClient = quote.clientId && (await client.query(
      `SELECT id FROM clients
        WHERE id = $1::uuid AND empresa_id = $2
          AND UPPER(BTRIM(COALESCE(assigned_seller, ''))) = ANY($3::text[])
        FOR SHARE`,
      [quote.clientId, session.companyId, accessNames],
    )).rows[0];
    if (!assignedClient) throw new ApiError(403, "Presupuesto fuera de tu cartera asignada");
  }
  return quote;
}

export async function dismissQuoteRecontact(session: AuthSession, input: DismissQuoteRecontactInput) {
  if (!UUID_PATTERN.test(input.quoteId) || input.missionKey !== `quote-${input.quoteId}`) {
    throw new ApiError(400, "Misión de presupuesto inválida");
  }
  const accessNames = await customerAccessNames(session);

  await withCompanyContext(session.companyId, async (client) => {
    const quote = await lockAccessibleQuote(client, session, input.quoteId, accessNames);
    if (input.reason !== undefined) {
      if (quote.status === "rechazada") return;
      if (quote.status !== "pendiente") throw new ApiError(409, "El presupuesto ya no está pendiente");
    }
    if (quote.status !== "pendiente") throw new ApiError(404, "Presupuesto pendiente no encontrado");

    await client.query(
      `UPDATE quotes
          SET status = 'rechazada', updated_at = NOW()
        WHERE id = $1::uuid AND empresa_id = $2`,
      [input.quoteId, session.companyId],
    );

    await client.query(
      `INSERT INTO sales_mission_completions
         (empresa_id, seller_id, mission_key, mission_kind, entity_id,
          customer_id, next_followup_on, notes, resolution)
       SELECT $1, $2::uuid, $3, 'presupuesto', $4::uuid, $5::uuid, $6::date, $7, 'service_rejected'
        WHERE NOT EXISTS (
          SELECT 1 FROM sales_mission_completions
           WHERE empresa_id = $1 AND entity_id = $4::uuid
             AND mission_kind = 'presupuesto' AND resolution = 'service_rejected'
        )`,
      [
        session.companyId, session.userId, input.missionKey, input.quoteId, quote.clientId, localDateIso(),
        input.reason ?? "Recontacto eliminado: el cliente rechazó el presupuesto.",
      ],
    );
  });
}

export async function completeSalesMission(session: AuthSession, input: CompleteMissionInput) {
  validateCompletion(input);
  const notes = (input.notes ?? "").trim();
  const candidates = sellerCandidates(session);
  const accessNames = input.kind === "presupuesto" ? await customerAccessNames(session) : null;

  if (input.kind === "cliente") await assertVendorOwnsClient(session, input.entityId);

  await withCompanyContext(session.companyId, async (client) => {
    let customerId: string | null = null;

    if (input.kind === "cliente") {
      customerId = input.entityId;
      const customer = await client.query<{ id: string }>(
        CUSTOMER_MISSION_LOOKUP_SQL,
        [input.entityId, session.companyId],
      );
      if (!customer.rows[0]) throw new ApiError(404, "Cliente no encontrado");
      await client.query(
        `INSERT INTO crm_sales_activities
           (empresa_id, seller_id, customer_id, activity_type, outcome, notes, next_followup)
         VALUES ($1, $2::uuid, $3::uuid, 'seguimiento', 'contactado', $4, $5::date)`,
        [session.companyId, session.userId, customerId, notes, input.nextFollowupOn],
      );
    }

    if (input.kind === "lead") {
      const lead = await client.query<{ id: string }>(
        `UPDATE crm_leads
            SET next_followup = $1::date, updated_at = NOW()
          WHERE id = $2::uuid AND empresa_id = $3
            AND UPPER(BTRIM(COALESCE(assigned_seller, ''))) = ANY($4::text[])
            AND stage IN ('nuevo', 'contactado', 'interesado')
          RETURNING id::text`,
        [input.nextFollowupOn, input.entityId, session.companyId, candidates],
      );
      if (!lead.rows[0]) throw new ApiError(404, "Prospecto no encontrado");
      await client.query(
        `INSERT INTO crm_sales_activities
           (empresa_id, seller_id, lead_id, activity_type, outcome, source_bucket, notes, next_followup)
         VALUES ($1, $2::uuid, $3::uuid, 'seguimiento', 'contactado', 'lead', $4, $5::date)`,
        [session.companyId, session.userId, input.entityId, notes, input.nextFollowupOn],
      );
    }

    if (input.kind === "presupuesto") {
      const quote = await lockAccessibleQuote(client, session, input.entityId, accessNames);
      if (quote.status !== "pendiente") throw new ApiError(404, "Presupuesto pendiente no encontrado");
      // Older dismissals were recorded only in the mission history.
      const rejection = await client.query(
        `SELECT 1 FROM sales_mission_completions
          WHERE empresa_id = $1 AND entity_id = $2::uuid
            AND mission_kind = 'presupuesto' AND resolution = 'service_rejected'
          LIMIT 1`,
        [session.companyId, input.entityId],
      );
      if (rejection.rows.length) throw new ApiError(404, "Presupuesto pendiente no encontrado");
      customerId = quote.clientId;
    }

    if (input.kind === "lista") {
      const share = await client.query<{ customer_id: string | null }>(
        `UPDATE price_list_shares
            SET follow_up_on = $1::date, updated_at = NOW()
          WHERE id = $2::uuid AND empresa_id = $3 AND seller_id = $4::uuid
            AND status = 'pendiente'
          RETURNING customer_id::text`,
        [input.nextFollowupOn, input.entityId, session.companyId, session.userId],
      );
      if (!share.rows[0]) throw new ApiError(404, "Seguimiento de lista no encontrado");
      customerId = share.rows[0].customer_id;
    }

    await client.query(
      `INSERT INTO sales_mission_completions
         (empresa_id, seller_id, mission_key, mission_kind, entity_id,
          customer_id, next_followup_on, notes)
       VALUES ($1, $2::uuid, $3, $4, $5::uuid, $6::uuid, $7::date, $8)`,
      [
        session.companyId,
        session.userId,
        input.missionKey,
        input.kind,
        input.entityId,
        customerId,
        input.nextFollowupOn,
        notes,
      ],
    );
  });
}
