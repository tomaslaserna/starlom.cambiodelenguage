import type { AuthSession } from "@/lib/auth";
import { listSalesToCollect } from "@/lib/collections";
import { getDbPool, queryWithCompanyContext } from "@/lib/db";
import { sessionCanReadCollections } from "@/lib/route-auth";
import { BUSINESS_TIME_ZONE, localDateIso } from "@/lib/timezone";

export type PushEventCategory = "collections" | "calendar";

export type PushEvent = {
  eventKey: string;
  companyId: number;
  userId: string;
  category: PushEventCategory;
  title: string;
  body: string;
  href: "/payments/accounts" | "/calendar" | `/calendar?activity=${string}`;
};

type RecipientRow = {
  user_id: string;
  username: string;
  email: string;
  display_name: string;
  role: string;
  collections_enabled: boolean;
  calendar_enabled: boolean;
};

type CalendarPushRow = {
  id: string;
  title: string;
  recipient_user_id: string;
  scheduled_at: string;
};

const localClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function localParts(now: Date) {
  const parts = Object.fromEntries(localClock.formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date,
    day: Number(parts.day),
    weekday: new Date(`${date}T12:00:00Z`).getUTCDay(),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function isCollectionDispatchWindow(now: Date) {
  const local = localParts(now);
  return local.hour === 9 && local.minute >= 0 && local.minute < 5;
}

function collectionReminderCycle(
  sale: Awaited<ReturnType<typeof listSalesToCollect>>[number],
  today: string,
) {
  if (sale.dueDate === today) return 0;
  if (sale.overdue && sale.overdueDays > 0 && sale.overdueDays % 5 === 0) {
    return sale.overdueDays;
  }
  return null;
}

function remittanceNumber(receiptNumber: number) {
  return `#${String(receiptNumber).padStart(4, "0")}`;
}

function recipientSession(company: { id: number; name: string }, recipient: RecipientRow): AuthSession {
  return {
    userId: recipient.user_id,
    username: recipient.username,
    email: recipient.email,
    displayName: recipient.display_name,
    role: recipient.role,
    companyId: company.id,
    companyName: company.name,
    expiresAt: Math.floor(Date.now() / 1000) + 300,
  };
}

async function listRecipients(companyId: number) {
  const result = await queryWithCompanyContext<RecipientRow>(companyId, `
    SELECT DISTINCT
      p.id::text AS user_id,
      COALESCE(NULLIF(p.username, ''), p.email, '') AS username,
      COALESCE(p.email, '') AS email,
      COALESCE(p.full_name, p.username, p.email, '') AS display_name,
      COALESCE(ue.role::text, p.role::text, '') AS role,
      BOOL_OR(ps.collections_enabled) AS collections_enabled,
      BOOL_OR(ps.calendar_enabled) AS calendar_enabled
    FROM push_subscriptions ps
    JOIN profiles p ON p.id = ps.user_id AND p.active = TRUE
    JOIN usuario_empresa ue ON ue.id_usuario = p.id AND ue.empresa_id = ps.empresa_id AND ue.activo = TRUE
    WHERE ps.empresa_id = $1
    GROUP BY p.id, p.username, p.email, p.full_name, ue.role, p.role
  `, [companyId], { cache: false });
  return result.rows;
}

async function listCalendarReminders(companyId: number, now: Date) {
  // Delivery reservations are idempotent per device/event. A wider lookback lets
  // the next healthy cron recover reminders after a deployment or provider delay.
  const from = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const to = now.toISOString();
  const result = await queryWithCompanyContext<CalendarPushRow>(companyId, `
    SELECT
      a.id::text,
      a.title,
      COALESCE(a.assignee_profile_id, a.owner_profile_id)::text AS recipient_user_id,
      COALESCE(a.remind_at, a.due_at, a.starts_at)::text AS scheduled_at
    FROM calendar_activities a
    JOIN profiles p ON p.id = COALESCE(a.assignee_profile_id, a.owner_profile_id) AND p.active = TRUE
    JOIN usuario_empresa ue
      ON ue.id_usuario = p.id
      AND ue.empresa_id = a.empresa_id
      AND ue.activo = TRUE
    WHERE a.empresa_id = $1
      AND COALESCE(a.assignee_profile_id, a.owner_profile_id) IS NOT NULL
      AND a.workflow_status IN ('planned', 'in_progress', 'waiting')
      AND COALESCE(a.remind_at, a.due_at, a.starts_at) > $2::timestamptz
      AND COALESCE(a.remind_at, a.due_at, a.starts_at) <= $3::timestamptz
  `, [companyId, from, to], { cache: false });
  return result.rows;
}

export async function listDuePushEvents(now: Date = new Date()): Promise<PushEvent[]> {
  const companies = await getDbPool().query<{ id: number; name: string }>(
    "SELECT id, nombre AS name FROM empresas WHERE activa = TRUE ORDER BY id",
  );
  const events: PushEvent[] = [];

  for (const company of companies.rows) {
    const recipients = await listRecipients(company.id);
    if (!recipients.length) continue;

    if (isCollectionDispatchWindow(now)) {
      const today = localDateIso(now);
      const due = (await listSalesToCollect(company.id))
        .map((sale) => ({ sale, cycle: collectionReminderCycle(sale, today) }))
        .filter((item): item is { sale: typeof item.sale; cycle: number } => item.cycle !== null);
      if (due.length) {
        const authorizedRecipients: RecipientRow[] = [];
        for (const recipient of recipients.filter((row) => row.collections_enabled)) {
          if (!(await sessionCanReadCollections(recipientSession(company, recipient)))) continue;
          authorizedRecipients.push(recipient);
        }
        for (const { sale, cycle } of due) {
          const remittance = remittanceNumber(sale.receiptNumber);
          for (const recipient of authorizedRecipients) {
            events.push({
              eventKey: `collections:${sale.id}:overdue:${cycle}`,
              companyId: company.id,
              userId: recipient.user_id,
              category: "collections",
              title: `Cobro vencido · ${sale.customerName}`,
              body: cycle === 0
                ? `Venció hoy el remito ${remittance}.`
                : `El remito ${remittance} lleva ${cycle} días vencido.`,
              href: "/payments/accounts",
            });
          }
        }
      }
    }

    const reminders = await listCalendarReminders(company.id, now);
    for (const reminder of reminders) {
      const occurrence = new Date(reminder.scheduled_at).toISOString();
      const recipientsForReminder = recipients.filter((recipient) =>
        recipient.calendar_enabled
        && recipient.user_id === reminder.recipient_user_id,
      );
      for (const recipient of recipientsForReminder) {
        events.push({
          eventKey: `calendar:${reminder.id}:${occurrence}`,
          companyId: company.id,
          userId: recipient.user_id,
          category: "calendar",
          title: "Recordatorio de calendario",
          body: reminder.title,
          href: `/calendar?activity=${reminder.id}`,
        });
      }
    }
  }

  return events;
}

