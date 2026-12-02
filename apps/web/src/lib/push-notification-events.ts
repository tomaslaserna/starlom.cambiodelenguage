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
  href: "/payments/accounts" | "/calendar";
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

type ReminderRow = {
  source: "personal" | "assigned";
  id: string;
  recipient_username: string;
  scheduled_at: string | null;
  recurrence_type?: string | null;
  recurrence_day_month?: number | null;
  recurrence_day_week?: number | null;
  recurrence_time?: string | null;
  recurrence_active?: boolean | null;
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

function recurringOccurrence(row: ReminderRow, now: Date) {
  if (!row.recurrence_active || !row.recurrence_time) return null;
  const match = /^(\d{2}):(\d{2})/.exec(row.recurrence_time);
  if (!match) return null;
  const local = localParts(now);
  const scheduledMinutes = Number(match[1]) * 60 + Number(match[2]);
  const nowMinutes = local.hour * 60 + local.minute;
  if (!(scheduledMinutes > nowMinutes - 5 && scheduledMinutes <= nowMinutes)) return null;
  if (row.recurrence_type === "semanal" && row.recurrence_day_week !== local.weekday) return null;
  if (row.recurrence_type === "mensual" && row.recurrence_day_month !== local.day) return null;
  if (!['diaria', 'semanal', 'mensual'].includes(row.recurrence_type ?? "")) return null;
  return `${local.date}T${match[1]}:${match[2]}`;
}

function reminderOccurrence(row: ReminderRow, now: Date) {
  if (row.scheduled_at) {
    const timestamp = Date.parse(row.scheduled_at);
    if (Number.isFinite(timestamp) && timestamp > now.getTime() - 5 * 60_000 && timestamp <= now.getTime()) {
      return new Date(timestamp).toISOString();
    }
  }
  return recurringOccurrence(row, now);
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
  const from = new Date(now.getTime() - 5 * 60_000).toISOString();
  const to = now.toISOString();
  const result = await queryWithCompanyContext<ReminderRow>(companyId, `
    SELECT 'personal'::text AS source, id::text, COALESCE(usuario, '') AS recipient_username,
           COALESCE(fecha_envio, fecha_limite)::text AS scheduled_at,
           recurrencia_tipo AS recurrence_type, recurrencia_dia_mes AS recurrence_day_month,
           recurrencia_dia_semana AS recurrence_day_week, recurrencia_hora AS recurrence_time,
           recurrencia_activa AS recurrence_active
    FROM recordatorios
    WHERE empresa_id = $1 AND completado = 0
      AND ((COALESCE(fecha_envio, fecha_limite) > $2::timestamptz AND COALESCE(fecha_envio, fecha_limite) <= $3::timestamptz)
        OR recurrencia_activa = TRUE)
    UNION ALL
    SELECT 'assigned'::text AS source, id::text, COALESCE(asignado_a, '') AS recipient_username,
           COALESCE(fecha_envio, fecha_limite)::text AS scheduled_at,
           recurrencia_tipo AS recurrence_type, recurrencia_dia_mes AS recurrence_day_month,
           recurrencia_dia_semana AS recurrence_day_week, recurrencia_hora AS recurrence_time,
           recurrencia_activa AS recurrence_active
    FROM tareas_asignadas
    WHERE empresa_id = $1 AND completado = 0
      AND ((COALESCE(fecha_envio, fecha_limite) > $2::timestamptz AND COALESCE(fecha_envio, fecha_limite) <= $3::timestamptz)
        OR recurrencia_activa = TRUE)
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
      const due = (await listSalesToCollect(company.id)).filter((sale) =>
        sale.dueDate === today || (sale.overdue && sale.overdueDays === 1),
      );
      if (due.length) {
        for (const recipient of recipients.filter((row) => row.collections_enabled)) {
          if (!(await sessionCanReadCollections(recipientSession(company, recipient)))) continue;
          events.push({
            eventKey: `collections:${today}`,
            companyId: company.id,
            userId: recipient.user_id,
            category: "collections",
            title: "Cobros pendientes",
            body: "Tenés cobranzas para revisar hoy en Starlim.",
            href: "/payments/accounts",
          });
        }
      }
    }

    const reminders = await listCalendarReminders(company.id, now);
    for (const reminder of reminders) {
      const occurrence = reminderOccurrence(reminder, now);
      if (!occurrence) continue;
      if (!reminder.recipient_username) continue;
      const recipientsForReminder = recipients.filter((recipient) =>
        recipient.calendar_enabled
        && recipient.username === reminder.recipient_username,
      );
      for (const recipient of recipientsForReminder) {
        events.push({
          eventKey: `calendar:${reminder.source}:${reminder.id}:${occurrence}`,
          companyId: company.id,
          userId: recipient.user_id,
          category: "calendar",
          title: "Recordatorio de calendario",
          body: "Tenés un recordatorio para revisar en Starlim.",
          href: "/calendar",
        });
      }
    }
  }

  return events;
}

