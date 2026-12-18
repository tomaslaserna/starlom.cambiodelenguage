import { listAdministrationPushSignals, type AdministrationHref } from "@/lib/administration-calendar-signals";
import { listSalesToCollect } from "@/lib/collections";
import { getCustomerFollowUp } from "@/lib/customer-follow-up";
import { getDbPool, queryWithCompanyContext } from "@/lib/db";
import { BUSINESS_TIME_ZONE, localDateIso } from "@/lib/timezone";

export { isAdministrationPushCurrent } from "@/lib/administration-calendar-signals";

export type PushEventCategory = "collections" | "sales" | "calendar";

export type PushEvent = {
  eventKey: string;
  companyId: number;
  userId: string;
  category: PushEventCategory;
  title: string;
  body: string;
  href: AdministrationHref | "/payments/accounts" | "/sales-engine" | "/crm/presupuestos" | "/calendar" | `/calendar?activity=${string}`;
};

type RecipientRow = {
  user_id: string;
  username: string;
  email: string;
  display_name: string;
  role: string;
  can_read_collections: boolean;
  collections_enabled: boolean;
  sales_enabled: boolean;
  calendar_enabled: boolean;
};

type CalendarPushRow = { id: string; title: string; recipient_user_id: string; scheduled_at: string };
type CustomerOwnerRow = { client_id: string; assigned_seller_id: string | null; assigned_seller: string };
type QuotePushRow = { id: string; client_name: string; seller_id: string | null };
type MissionPushRow = { mission_key: string; mission_kind: string; entity_id: string; seller_id: string | null; recipient_name: string };
type LeadPushRow = { id: string; recipient_name: string; assigned_seller: string };
type PriceListPushRow = { id: string; recipient_name: string; seller_id: string | null };
type RepurchaseCandidate = { customerId: string; customerName: string; expectedNextPurchase: string };

const localClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const SELLER_ALIASES: Record<string, string> = {
  fran: "francisco valdes",
  francisco: "francisco valdes",
  "francisco valdes": "francisco valdes",
  matias: "matias ferrer",
  "matias ferrer": "matias ferrer",
  lucas: "lucas la serna",
  lucaslaserna: "lucas la serna",
  "lucas la serna": "lucas la serna",
  augusto: "augusto finocchietti",
  "augusto finocchietti": "augusto finocchietti",
};

function localParts(now: Date) {
  const parts = Object.fromEntries(localClock.formatToParts(now).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), minute: Number(parts.minute) };
}

export function isDailyCommercialDispatchWindow(now: Date) {
  const local = localParts(now);
  return local.hour === 9 && local.minute >= 0 && local.minute < 5;
}

export const isCollectionDispatchWindow = isDailyCommercialDispatchWindow;

function normalizedIdentity(value: string) {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es").trim().replace(/\s+/g, " ");
  return SELLER_ALIASES[normalized] ?? normalized;
}

function recipientByName(recipients: RecipientRow[], sellerName: string) {
  const target = normalizedIdentity(sellerName);
  if (!target) return undefined;
  return recipients.find((recipient) => {
    const identities = [recipient.display_name, recipient.username].map(normalizedIdentity);
    return identities.includes(target) || identities.some((identity) => SELLER_ALIASES[identity] === target);
  });
}

function responsibleRecipients(recipients: RecipientRow[], sellerName = "", sellerId: string | null = null) {
  const named = recipientByName(recipients, sellerName);
  if (named) return [named];
  const assigned = sellerId ? recipients.find((recipient) => recipient.user_id === sellerId) : undefined;
  if (assigned) return [assigned];
  return recipients.filter((recipient) => normalizedIdentity(recipient.role) === "administrador");
}

function eventIdentity(event: PushEvent) {
  return `${event.userId}:${event.eventKey}`;
}

function appendEvent(events: Map<string, PushEvent>, event: PushEvent) {
  const key = eventIdentity(event);
  if (!events.has(key)) events.set(key, event);
}

function appendTargetedEvent(
  events: Map<string, PushEvent>,
  recipients: RecipientRow[],
  target: { sellerName?: string; sellerId?: string | null },
  event: Omit<PushEvent, "userId">,
) {
  for (const recipient of responsibleRecipients(recipients, target.sellerName, target.sellerId ?? null)) {
    appendEvent(events, { ...event, userId: recipient.user_id });
  }
}

async function listRecipients(companyId: number) {
  const result = await queryWithCompanyContext<RecipientRow>(companyId, `
    SELECT
      p.id::text AS user_id,
      COALESCE(NULLIF(p.username, ''), p.email, '') AS username,
      COALESCE(p.email, '') AS email,
      COALESCE(p.full_name, p.username, p.email, '') AS display_name,
      COALESCE(ue.role::text, p.role::text, '') AS role,
      (
        COALESCE(ue.role::text, p.role::text, '') IN ('administrador', 'jefe')
        OR EXISTS (
          SELECT 1 FROM profile_permissions pp
           WHERE pp.profile_id = p.id AND pp.empresa_id = ue.empresa_id
             AND pp.permission_key IN ('cobranzas.ver', 'cobranzas.ver_solo_lectura')
        )
        OR EXISTS (
          SELECT 1 FROM role_permissions rp
          JOIN app_permissions ap ON ap.key = rp.permission_key AND ap.sensitive = FALSE
           WHERE rp.role::text = COALESCE(ue.role::text, p.role::text, '')
             AND rp.permission_key IN ('cobranzas.ver', 'cobranzas.ver_solo_lectura')
        )
      ) AS can_read_collections,
      COALESCE(BOOL_OR(ps.collections_enabled), FALSE) AS collections_enabled,
      COALESCE(BOOL_OR(ps.sales_enabled), FALSE) AS sales_enabled,
      COALESCE(BOOL_OR(ps.calendar_enabled), FALSE) AS calendar_enabled
    FROM profiles p
    JOIN usuario_empresa ue ON ue.id_usuario = p.id AND ue.empresa_id = $1 AND ue.activo = TRUE
    LEFT JOIN push_subscriptions ps ON ps.user_id = p.id AND ps.empresa_id = ue.empresa_id
    WHERE p.active = TRUE
    GROUP BY p.id, p.username, p.email, p.full_name, ue.empresa_id, ue.role, p.role
  `, [companyId], { cache: false });
  return result.rows;
}

async function listCustomerOwners(companyId: number, clientIds: string[]) {
  if (!clientIds.length) return [];
  const result = await queryWithCompanyContext<CustomerOwnerRow>(companyId, `
    SELECT c.id::text AS client_id, c.assigned_seller_id::text, COALESCE(c.assigned_seller, '') AS assigned_seller
      FROM clients c
     WHERE c.empresa_id = $1 AND c.active = TRUE AND c.id = ANY($2::uuid[])
  `, [companyId, clientIds], { cache: false });
  return result.rows;
}

async function listQuotesExpiringToday(companyId: number, today: string) {
  const result = await queryWithCompanyContext<QuotePushRow>(companyId, `
    SELECT q.id::text, COALESCE(NULLIF(BTRIM(q.client_name), ''), c.display_name, c.legal_name, 'Cliente') AS client_name,
           q.seller_id::text
      FROM quotes q
      LEFT JOIN clients c ON c.id = q.client_id AND c.empresa_id = q.empresa_id
     WHERE q.empresa_id = $1 AND q.status = 'pendiente'
       AND (q.created_at::date + COALESCE(q.validity_days, 0)) = $2::date
  `, [companyId, today], { cache: false });
  return result.rows;
}

async function listMissionFollowups(companyId: number, today: string) {
  const result = await queryWithCompanyContext<MissionPushRow>(companyId, `
    WITH latest AS (
      SELECT DISTINCT ON (mission_key) *
        FROM sales_mission_completions
       WHERE empresa_id = $1
       ORDER BY mission_key, completed_at DESC, id DESC
    )
    SELECT latest.mission_key, latest.mission_kind, latest.entity_id::text, latest.seller_id::text,
           CASE latest.mission_kind
             WHEN 'cliente' THEN COALESCE((SELECT c.display_name FROM clients c WHERE c.id = latest.entity_id AND c.empresa_id = latest.empresa_id), 'Cliente')
             WHEN 'lead' THEN COALESCE((SELECT l.name FROM crm_leads l WHERE l.id = latest.entity_id AND l.empresa_id = latest.empresa_id), 'Prospecto')
             WHEN 'presupuesto' THEN COALESCE((SELECT q.client_name FROM quotes q WHERE q.id = latest.entity_id AND q.empresa_id = latest.empresa_id), 'Cliente')
             WHEN 'lista' THEN COALESCE((SELECT p.recipient_name FROM price_list_shares p WHERE p.id = latest.entity_id AND p.empresa_id = latest.empresa_id), 'Cliente')
             ELSE 'Cliente'
           END AS recipient_name
      FROM latest
     WHERE latest.next_followup_on = $2::date
       AND latest.mission_kind <> 'lead'
       AND latest.resolution <> 'service_rejected'
       AND NOT (latest.customer_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM sales s WHERE s.empresa_id = latest.empresa_id AND s.client_id = latest.customer_id
           AND s.created_at > latest.completed_at AND COALESCE(s.order_status, s.status, '') <> 'cancelado'
       ))
  `, [companyId, today], { cache: false });
  return result.rows;
}

async function listLeadFollowups(companyId: number, today: string) {
  const result = await queryWithCompanyContext<LeadPushRow>(companyId, `
    SELECT l.id::text, COALESCE(NULLIF(BTRIM(l.name), ''), 'Prospecto') AS recipient_name,
           COALESCE(l.assigned_seller, '') AS assigned_seller
      FROM crm_leads l
     WHERE l.empresa_id = $1 AND l.next_followup = $2::date
       AND l.stage IN ('nuevo', 'contactado', 'interesado')
  `, [companyId, today], { cache: false });
  return result.rows;
}

async function listPriceListFollowups(companyId: number, today: string) {
  const result = await queryWithCompanyContext<PriceListPushRow>(companyId, `
    SELECT p.id::text, COALESCE(NULLIF(BTRIM(p.recipient_name), ''), 'Cliente') AS recipient_name, p.seller_id::text
      FROM price_list_shares p
     WHERE p.empresa_id = $1 AND p.follow_up_on = $2::date AND p.status = 'pendiente'
  `, [companyId, today], { cache: false });
  return result.rows;
}

async function listCalendarReminders(companyId: number, now: Date) {
  const from = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const result = await queryWithCompanyContext<CalendarPushRow>(companyId, `
    SELECT a.id::text, a.title,
           COALESCE(a.assignee_profile_id, a.owner_profile_id)::text AS recipient_user_id,
           COALESCE(a.remind_at, a.due_at, a.starts_at)::text AS scheduled_at
      FROM calendar_activities a
      JOIN profiles p ON p.id = COALESCE(a.assignee_profile_id, a.owner_profile_id) AND p.active = TRUE
      JOIN usuario_empresa ue ON ue.id_usuario = p.id AND ue.empresa_id = a.empresa_id AND ue.activo = TRUE
     WHERE a.empresa_id = $1
       AND COALESCE(a.assignee_profile_id, a.owner_profile_id) IS NOT NULL
       AND a.workflow_status IN ('planned', 'in_progress', 'waiting')
       AND COALESCE(a.remind_at, a.due_at, a.starts_at) > $2::timestamptz
       AND COALESCE(a.remind_at, a.due_at, a.starts_at) <= $3::timestamptz
  `, [companyId, from, now.toISOString()], { cache: false });
  return result.rows;
}

function missionKind(kind: string) {
  if (kind === "presupuesto") return "quote";
  if (kind === "lista") return "price-list";
  if (kind === "cliente") return "client";
  return "lead";
}

export async function listDuePushEvents(now: Date = new Date()): Promise<PushEvent[]> {
  const companies = await getDbPool().query<{ id: number; name: string }>("SELECT id, nombre AS name FROM empresas WHERE activa = TRUE ORDER BY id");
  const events = new Map<string, PushEvent>();
  const commercialWindow = isDailyCommercialDispatchWindow(now);

  for (const company of companies.rows) {
    // Calendar reminders already check active membership in their own query.
    if (commercialWindow) {
      const recipients = await listRecipients(company.id);
      if (!recipients.length) continue;
      const today = localDateIso(now);
      const sales = (await listSalesToCollect(company.id)).filter((sale) => sale.dueDate === today);
      const collectionRecipients = recipients.filter((recipient) => recipient.can_read_collections);
      for (const sale of sales) {
        appendTargetedEvent(events, collectionRecipients, { sellerName: sale.sellerName, sellerId: sale.assignedSellerId }, {
          eventKey: `collections:${sale.id}:due:${today}`,
          companyId: company.id,
          category: "collections",
          title: `Cobrar a ${sale.customerName} hoy`,
          body: `Hoy vence una venta de ${sale.customerName}. Recordá gestionar el cobro.`,
          href: "/payments/accounts",
        });
      }

      const followUp = await getCustomerFollowUp(company.id);
      const repurchases = (followUp.groups.contactar ?? [])
        .filter((customer): customer is RepurchaseCandidate => {
          if (!customer || typeof customer !== "object") return false;
          const candidate = customer as Partial<RepurchaseCandidate>;
          return typeof candidate.customerId === "string"
            && typeof candidate.customerName === "string"
            && candidate.expectedNextPurchase === today;
        });
      const owners = await listCustomerOwners(company.id, repurchases.map((customer) => customer.customerId));
      const ownersByClient = new Map(owners.map((owner) => [owner.client_id, owner]));
      for (const customer of repurchases) {
        const owner = ownersByClient.get(customer.customerId);
        if (!owner) continue;
        appendTargetedEvent(events, recipients, { sellerName: owner?.assigned_seller, sellerId: owner?.assigned_seller_id }, {
          eventKey: `sales:repurchase:${customer.customerId}:${today}`,
          companyId: company.id,
          category: "sales",
          title: `Recompra de ${customer.customerName}`,
          body: `Hoy ${customer.customerName} debería volver a pedir. Contactalo para anticipar la compra.`,
          href: "/sales-engine",
        });
      }

      for (const quote of await listQuotesExpiringToday(company.id, today)) {
        appendTargetedEvent(events, recipients, { sellerId: quote.seller_id }, {
          eventKey: `sales:quote:${quote.id}:${today}`,
          companyId: company.id,
          category: "sales",
          title: `Presupuesto de ${quote.client_name}`,
          body: `Hoy vence el presupuesto de ${quote.client_name}. Es una oportunidad de cierre.`,
          href: "/crm/presupuestos",
        });
      }

      for (const mission of await listMissionFollowups(company.id, today)) {
        if (mission.mission_kind === "lead") continue;
        const kind = missionKind(mission.mission_kind);
        appendTargetedEvent(events, recipients, { sellerId: mission.seller_id }, {
          eventKey: `sales:${kind}:${mission.entity_id}:${today}`,
          companyId: company.id,
          category: "sales",
          title: `Recontactar a ${mission.recipient_name}`,
          body: `Hoy tenés programado recontactar a ${mission.recipient_name}.`,
          href: "/sales-engine",
        });
      }

      for (const lead of await listLeadFollowups(company.id, today)) {
        appendTargetedEvent(events, recipients, { sellerName: lead.assigned_seller }, {
          eventKey: `sales:lead:${lead.id}:${today}`,
          companyId: company.id,
          category: "sales",
          title: `Recontactar a ${lead.recipient_name}`,
          body: `Hoy tenés programado recontactar a ${lead.recipient_name}.`,
          href: "/sales-engine",
        });
      }

      for (const share of await listPriceListFollowups(company.id, today)) {
        appendTargetedEvent(events, recipients, { sellerId: share.seller_id }, {
          eventKey: `sales:price-list:${share.id}:${today}`,
          companyId: company.id,
          category: "sales",
          title: `Recontactar a ${share.recipient_name}`,
          body: `Hoy corresponde dar seguimiento a la lista enviada a ${share.recipient_name}.`,
          href: "/sales-engine",
        });
      }
    }

    for (const reminder of await listCalendarReminders(company.id, now)) {
      const occurrence = new Date(reminder.scheduled_at).toISOString();
      appendEvent(events, {
        eventKey: `calendar:${reminder.id}:${occurrence}`,
        companyId: company.id,
        userId: reminder.recipient_user_id,
        category: "calendar",
        title: "Recordatorio de calendario",
        body: reminder.title,
        href: `/calendar?activity=${reminder.id}`,
      });
    }
  }

  if (commercialWindow) {
    for (const signal of await listAdministrationPushSignals(now)) appendEvent(events, signal);
  }
  return [...events.values()];
}
