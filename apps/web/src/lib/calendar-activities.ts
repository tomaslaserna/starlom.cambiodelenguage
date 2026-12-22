import { listAdministrationCalendarSignals, type AdministrationHref } from "@/lib/administration-calendar-signals";
import { ApiError } from "@/lib/api-response";
import type { PoolClient } from "pg";
import type { AuthSession } from "@/lib/auth";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import { BUSINESS_TIME_ZONE } from "@/lib/timezone";

const KINDS = new Set(["reminder", "delegated", "sales_followup", "collection", "order", "purchase", "system"]);
const PRIORITIES = new Set(["normal", "high", "urgent"]);
const RECURRENCES = new Set(["none", "daily", "weekly", "monthly"]);
const VIEWS = new Set(["today", "upcoming", "team", "overdue", "history"]);
const MANAGER_ROLES = new Set(["administrador", "jefe"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type CalendarActivityKind = "reminder" | "delegated" | "sales_followup" | "collection" | "order" | "purchase" | "system";
export type CalendarWorkflowStatus = "planned" | "in_progress" | "waiting" | "completed" | "cancelled";
export type CalendarPriority = "normal" | "high" | "urgent";
export type CalendarTimingState = "scheduled" | "pending" | "overdue";
export type CalendarActivityView = "today" | "upcoming" | "team" | "overdue" | "history";

export type CalendarRecurrence = {
  type: "none" | "daily" | "weekly" | "monthly";
  interval?: number;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  time?: string | null;
};

export type CalendarActivity = {
  href?: AdministrationHref;
  id: string;
  companyId: number;
  creatorProfileId: string | null;
  ownerProfileId: string | null;
  assigneeProfileId: string | null;
  creatorName: string | null;
  ownerName: string | null;
  assigneeName: string | null;
  kind: CalendarActivityKind;
  workflowStatus: CalendarWorkflowStatus;
  timingState: CalendarTimingState;
  priority: CalendarPriority;
  title: string;
  description: string;
  startsAt: string | null;
  dueAt: string | null;
  remindAt: string | null;
  recurrence: CalendarRecurrence;
  entityType: string | null;
  entityId: string | null;
  requiresCompletionNote: boolean;
  completionNote: string | null;
  completedAt: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type CalendarActivityDraft = {
  kind?: CalendarActivityKind;
  title: string;
  description?: string;
  assigneeProfileId?: string | null;
  priority?: CalendarPriority;
  startsAt?: string | null;
  dueAt?: string | null;
  remindAt?: string | null;
  recurrence?: CalendarRecurrence;
  entityType?: string | null;
  entityId?: string | null;
  requiresCompletionNote?: boolean;
};

export type CalendarActivityFilters = {
  activityId?: string;
  view?: CalendarActivityView;
  search?: string;
  assigneeProfileId?: string;
  from?: string;
  to?: string;
  limit?: number;
};

export type CalendarActivityCommand =
  | {
      type: "edit";
      patch: Partial<Pick<CalendarActivityDraft, "title" | "description" | "priority" | "startsAt" | "dueAt" | "remindAt" | "recurrence">>;
    }
  | { type: "start" }
  | { type: "wait"; followUpAt: string }
  | { type: "complete"; note?: string }
  | { type: "snooze"; until: string }
  | { type: "reschedule"; startsAt?: string | null; dueAt: string; remindAt?: string | null }
  | { type: "reassign"; assigneeProfileId: string }
  | { type: "cancel"; reason: string };

type CalendarActivityRow = {
  id: string;
  empresa_id: number;
  creator_profile_id: string | null;
  owner_profile_id: string | null;
  assignee_profile_id: string | null;
  creator_name?: string | null;
  owner_name?: string | null;
  assignee_name?: string | null;
  kind: CalendarActivityKind;
  workflow_status: CalendarWorkflowStatus;
  priority: CalendarPriority;
  title: string;
  description: string;
  starts_at: string | Date | null;
  due_at: string | Date | null;
  remind_at: string | Date | null;
  recurrence: CalendarRecurrence;
  entity_type: string | null;
  entity_id: string | null;
  requires_completion_note: boolean;
  completion_note: string | null;
  completed_at: string | Date | null;
  cancellation_reason: string | null;
  cancelled_at: string | Date | null;
  version: number;
  created_at: string | Date;
  updated_at: string | Date;
};

function timingState(row: CalendarActivityRow): CalendarTimingState {
  if (row.workflow_status === "completed" || row.workflow_status === "cancelled") return "scheduled";
  const effective = row.due_at || row.remind_at || row.starts_at;
  if (!effective) return "pending";
  return new Date(effective).getTime() < Date.now() ? "overdue" : "scheduled";
}

function calendarTimestamp(value: string | Date): string;
function calendarTimestamp(value: string | Date | null): string | null;
function calendarTimestamp(value: string | Date | null): string | null {
  return value instanceof Date ? value.toISOString() : value;
}

function mapActivity(row: CalendarActivityRow): CalendarActivity {
  return {
    id: row.id,
    companyId: Number(row.empresa_id),
    creatorProfileId: row.creator_profile_id,
    ownerProfileId: row.owner_profile_id,
    assigneeProfileId: row.assignee_profile_id,
    creatorName: row.creator_name ?? null,
    ownerName: row.owner_name ?? null,
    assigneeName: row.assignee_name ?? null,
    kind: row.kind,
    workflowStatus: row.workflow_status,
    timingState: timingState(row),
    priority: row.priority,
    title: row.title,
    description: row.description,
    startsAt: calendarTimestamp(row.starts_at),
    dueAt: calendarTimestamp(row.due_at),
    remindAt: calendarTimestamp(row.remind_at),
    recurrence: row.recurrence,
    entityType: row.entity_type,
    entityId: row.entity_id,
    requiresCompletionNote: row.requires_completion_note,
    completionNote: row.completion_note,
    completedAt: calendarTimestamp(row.completed_at),
    cancellationReason: row.cancellation_reason,
    cancelledAt: calendarTimestamp(row.cancelled_at),
    version: Number(row.version),
    createdAt: calendarTimestamp(row.created_at),
    updatedAt: calendarTimestamp(row.updated_at),
  };
}

function normalizedRole(role: string) {
  return ({ Admin: "administrador", Jefe: "jefe", Jefe1: "jefe" } as Record<string, string>)[role] ?? role.toLowerCase();
}

function timestampOrNull(value: string | null | undefined, label: string) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) throw new ApiError(400, `${label} no tiene una fecha valida`);
  return new Date(timestamp).toISOString();
}

function validatedRecurrence(value: CalendarRecurrence | undefined): CalendarRecurrence {
  const recurrence = value ?? { type: "none" };
  if (!RECURRENCES.has(recurrence.type)) throw new ApiError(400, "La recurrencia no es valida");
  if (recurrence.interval !== undefined && (!Number.isInteger(recurrence.interval) || recurrence.interval < 1 || recurrence.interval > 365)) {
    throw new ApiError(400, "El intervalo de recurrencia no es valido");
  }
  if (recurrence.dayOfWeek != null && (!Number.isInteger(recurrence.dayOfWeek) || recurrence.dayOfWeek < 0 || recurrence.dayOfWeek > 6)) {
    throw new ApiError(400, "El dia semanal no es valido");
  }
  if (recurrence.dayOfMonth != null && (!Number.isInteger(recurrence.dayOfMonth) || recurrence.dayOfMonth < 1 || recurrence.dayOfMonth > 31)) {
    throw new ApiError(400, "El dia mensual no es valido");
  }
  return recurrence;
}

export async function listCalendarActivities(
  session: AuthSession,
  filters: CalendarActivityFilters = {},
): Promise<CalendarActivity[]> {
  const view = filters.view && VIEWS.has(filters.view) ? filters.view : "upcoming";
  const isManager = MANAGER_ROLES.has(normalizedRole(session.role));
  if (view === "team" && !isManager) throw new ApiError(403, "No tenes permiso para ver la agenda del equipo");

  const params: unknown[] = [session.companyId];
  const where = ["a.empresa_id = $1"];
  if (view === "team") {
    where.push("a.assignee_profile_id IS NOT NULL");
  } else {
    params.push(session.userId);
    where.push(`(a.owner_profile_id = $${params.length} OR a.creator_profile_id = $${params.length} OR a.assignee_profile_id = $${params.length})`);
  }

  const effectiveTime = "COALESCE(a.due_at, a.remind_at, a.starts_at)";
  if (filters.activityId) {
    if (!UUID_PATTERN.test(filters.activityId)) throw new ApiError(400, "Actividad invalida");
    params.push(filters.activityId);
    where.push(`a.id = $${params.length}::uuid`);
  } else if (view === "today") {
    params.push(BUSINESS_TIME_ZONE);
    where.push(`(${effectiveTime} IS NULL OR (${effectiveTime} >= (date_trunc('day', now() AT TIME ZONE $${params.length}) AT TIME ZONE $${params.length}) AND ${effectiveTime} < ((date_trunc('day', now() AT TIME ZONE $${params.length}) + interval '1 day') AT TIME ZONE $${params.length})))`);
    where.push("a.workflow_status NOT IN ('completed', 'cancelled')");
  } else if (view === "upcoming" || view === "team") {
    if (!filters.from && !filters.to) where.push(`(${effectiveTime} IS NULL OR ${effectiveTime} >= now())`);
    where.push("a.workflow_status NOT IN ('completed', 'cancelled')");
  } else if (view === "overdue") {
    where.push(`${effectiveTime} < now()`);
    where.push("a.workflow_status NOT IN ('completed', 'cancelled')");
  } else if (view === "history") {
    where.push("a.workflow_status IN ('completed', 'cancelled')");
  }
  if (!filters.activityId && view !== "history") {
    where.push(`(${effectiveTime} IS NULL OR ${effectiveTime} > now() - interval '7 days')`);
  }

  if (filters.search?.trim()) {
    params.push(`%${filters.search.trim().replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
    where.push(`(a.title ILIKE $${params.length} ESCAPE '\\' OR a.description ILIKE $${params.length} ESCAPE '\\')`);
  }
  if (filters.assigneeProfileId) {
    if (!UUID_PATTERN.test(filters.assigneeProfileId)) throw new ApiError(400, "Responsable invalido");
    params.push(filters.assigneeProfileId);
    where.push(`a.assignee_profile_id = $${params.length}::uuid`);
  }
  if (filters.from) {
    params.push(timestampOrNull(filters.from, "Desde"));
    where.push(`${effectiveTime} >= $${params.length}::timestamptz`);
  }
  if (filters.to) {
    params.push(timestampOrNull(filters.to, "Hasta"));
    where.push(`${effectiveTime} <= $${params.length}::timestamptz`);
  }
  const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 250);
  params.push(limit);

  const result = await queryWithCompanyContext<CalendarActivityRow>(
    session.companyId,
    `
      SELECT a.*,
             COALESCE(pc.full_name, pc.username, pc.email) AS creator_name,
             COALESCE(po.full_name, po.username, po.email) AS owner_name,
             COALESCE(pa.full_name, pa.username, pa.email) AS assignee_name
      FROM calendar_activities a
      LEFT JOIN profiles pc ON pc.id = a.creator_profile_id
      LEFT JOIN profiles po ON po.id = a.owner_profile_id
      LEFT JOIN profiles pa ON pa.id = a.assignee_profile_id
      WHERE ${where.join("\n        AND ")}
      ORDER BY
        CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
        ${effectiveTime} ASC NULLS LAST,
        a.created_at DESC
      LIMIT $${params.length}
    `,
    params,
    { cache: false },
  );
  const activities = result.rows.map(mapActivity);
  const signals = await listAdministrationCalendarSignals(session, { ...filters, view });
  if (!signals.length) return activities;
  const rank = { urgent: 0, high: 1, normal: 2 };
  const due = (item: CalendarActivity) => {
    const time = item.dueAt || item.remindAt || item.startsAt;
    return time ? Date.parse(time) : Infinity;
  };
  return activities.concat(signals).sort((a, b) =>
    rank[a.priority] - rank[b.priority] || due(a) - due(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt)
  ).slice(0, limit);
}

export async function listCalendarAssignees(session: AuthSession) {
  const result = await queryWithCompanyContext<{ id: string; name: string }>(
    session.companyId,
    `SELECT p.id::text, COALESCE(NULLIF(p.full_name, ''), p.username, p.email) AS name
     FROM profiles p
     JOIN usuario_empresa ue ON ue.id_usuario = p.id
     WHERE ue.empresa_id = $1 AND ue.activo = true AND p.active = true
     ORDER BY name`,
    [session.companyId],
    { cache: false },
  );
  return result.rows;
}

export async function createCalendarActivity(
  session: AuthSession,
  draft: CalendarActivityDraft,
): Promise<CalendarActivity> {
  return withCompanyContext(session.companyId, (client) => createCalendarActivityWithClient(session, draft, client));
}

export async function createCalendarActivityWithClient(
  session: AuthSession,
  draft: CalendarActivityDraft,
  client: PoolClient,
): Promise<CalendarActivity> {
  const title = String(draft.title ?? "").trim();
  if (!title) throw new ApiError(400, "El titulo es obligatorio");
  if (title.length > 180) throw new ApiError(400, "El titulo no puede superar 180 caracteres");
  const kind = draft.kind ?? (draft.assigneeProfileId ? "delegated" : "reminder");
  if (!KINDS.has(kind)) throw new ApiError(400, "El tipo de actividad no es valido");
  const priority = draft.priority ?? "normal";
  if (!PRIORITIES.has(priority)) throw new ApiError(400, "La prioridad no es valida");
  const assigneeProfileId = draft.assigneeProfileId || null;
  if (assigneeProfileId && !UUID_PATTERN.test(assigneeProfileId)) throw new ApiError(400, "Responsable invalido");
  if (kind !== "reminder" && !assigneeProfileId) throw new ApiError(400, "La actividad requiere un responsable activo");
  const recurrence = validatedRecurrence(draft.recurrence);
  const startsAt = timestampOrNull(draft.startsAt, "Inicio");
  const dueAt = timestampOrNull(draft.dueAt, "Vencimiento");
  const remindAt = timestampOrNull(draft.remindAt, "Aviso");
  if (startsAt && dueAt && Date.parse(dueAt) < Date.parse(startsAt)) {
    throw new ApiError(400, "El vencimiento no puede ser anterior al inicio");
  }

  {
    if (assigneeProfileId) {
      const assignee = await client.query<{ id: string; username: string | null }>(
        `
          SELECT p.id::text, p.username
          FROM profiles p
          JOIN usuario_empresa ue ON ue.id_usuario = p.id
          WHERE p.id = $1::uuid
            AND ue.empresa_id = $2
            AND ue.activo = true
            AND p.active = true
          LIMIT 1
        `,
        [assigneeProfileId, session.companyId],
      );
      if (!assignee.rows[0]) throw new ApiError(404, "El responsable seleccionado ya no esta activo en esta empresa");
    }

    const result = await client.query<CalendarActivityRow>(
      `
        INSERT INTO calendar_activities (
          empresa_id, creator_profile_id, owner_profile_id, assignee_profile_id,
          kind, priority, title, description, starts_at, due_at, remind_at,
          recurrence, entity_type, entity_id, requires_completion_note
        ) VALUES (
          $1, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8,
          $9::timestamptz, $10::timestamptz, $11::timestamptz,
          $12::jsonb, $13, $14, $15
        )
        RETURNING *
      `,
      [
        session.companyId,
        session.userId,
        kind === "reminder" && !assigneeProfileId ? session.userId : null,
        assigneeProfileId,
        kind,
        priority,
        title,
        String(draft.description ?? "").trim(),
        startsAt,
        dueAt,
        remindAt,
        JSON.stringify(recurrence),
        draft.entityType?.trim() || null,
        draft.entityId?.trim() || null,
        Boolean(draft.requiresCompletionNote || kind === "delegated"),
      ],
    );
    const row = result.rows[0];
    await client.query(
      `
        INSERT INTO calendar_activity_events (
          activity_id, empresa_id, actor_profile_id, event_type, resulting_version, payload
        ) VALUES ($1::uuid, $2, $3::uuid, 'created', $4, $5::jsonb)
      `,
      [row.id, session.companyId, session.userId, row.version, JSON.stringify({ kind, source: "calendar" })],
    );
    return mapActivity(row);
  }
}

function localDateTimeParts(value: string, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
  };
}

function zonedCalendarIso(target: { year: number; month: number; day: number; hour: number; minute: number }, timeZone: string) {
  const wall = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute, 0);
  let instant = wall;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = localDateTimeParts(new Date(instant).toISOString(), timeZone);
    const seenWall = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    instant += wall - seenWall;
  }
  return new Date(instant).toISOString();
}

export function nextCalendarOccurrence(value: string, recurrence: CalendarRecurrence, timeZone = BUSINESS_TIME_ZONE) {
  const current = localDateTimeParts(value, timeZone);
  const interval = Math.max(1, recurrence.interval ?? 1);
  const parsedTime = recurrence.time?.match(/^(\d{2}):(\d{2})$/);
  const hour = parsedTime ? Number(parsedTime[1]) : current.hour;
  const minute = parsedTime ? Number(parsedTime[2]) : current.minute;
  if (recurrence.type === "daily" || recurrence.type === "weekly") {
    const days = recurrence.type === "daily" ? interval : interval * 7;
    const date = new Date(Date.UTC(current.year, current.month - 1, current.day + days, 12));
    return zonedCalendarIso({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour, minute }, timeZone);
  }
  if (recurrence.type === "monthly") {
    const month = new Date(Date.UTC(current.year, current.month - 1 + interval, 1));
    const year = month.getUTCFullYear();
    const monthNumber = month.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const day = Math.min(recurrence.dayOfMonth ?? current.day, lastDay);
    return zonedCalendarIso({ year, month: monthNumber, day, hour, minute }, timeZone);
  }
  return null;
}

function shiftedTimestamp(value: string | null, base: string, nextBase: string) {
  if (!value) return null;
  return new Date(Date.parse(value) + Date.parse(nextBase) - Date.parse(base)).toISOString();
}

export async function updateCalendarActivity(
  session: AuthSession,
  id: string,
  expectedVersion: number,
  command: CalendarActivityCommand,
): Promise<CalendarActivity> {
  if (!UUID_PATTERN.test(id)) throw new ApiError(400, "Actividad invalida");
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new ApiError(400, "Version invalida");
  const patch = command.type === "edit" ? command.patch ?? {} : {};
  if (command.type === "edit" && patch.title !== undefined && !patch.title.trim()) throw new ApiError(400, "El titulo es obligatorio");
  if (command.type === "edit" && patch.recurrence) validatedRecurrence(patch.recurrence);
  if (command.type === "edit" && patch.priority !== undefined && !PRIORITIES.has(patch.priority)) throw new ApiError(400, "La prioridad no es valida");

  return withCompanyContext(session.companyId, async (client) => {
    const manager = MANAGER_ROLES.has(normalizedRole(session.role));
    const current = await client.query<CalendarActivityRow>(
      `SELECT * FROM calendar_activities
       WHERE id = $1::uuid AND empresa_id = $2
         AND ($3::boolean OR creator_profile_id = $4::uuid OR owner_profile_id = $4::uuid OR assignee_profile_id = $4::uuid)
       FOR UPDATE`,
      [id, session.companyId, manager, session.userId],
    );
    const rawExisting = current.rows[0];
    const existing = rawExisting && {
      ...rawExisting,
      starts_at: calendarTimestamp(rawExisting.starts_at),
      due_at: calendarTimestamp(rawExisting.due_at),
      remind_at: calendarTimestamp(rawExisting.remind_at),
    };
    if (!existing) throw new ApiError(404, "Actividad no encontrada o no autorizada");
    if (Number(existing.version) !== expectedVersion) throw new ApiError(409, "La actividad fue modificada por otra persona. Actualiza la agenda e intenta de nuevo");
    if (existing.workflow_status === "completed" || existing.workflow_status === "cancelled") throw new ApiError(409, "La actividad ya esta cerrada");
    if (command.type === "edit") {
      const nextStartsAt = patch.startsAt !== undefined ? timestampOrNull(patch.startsAt, "Inicio") : existing.starts_at;
      const nextDueAt = patch.dueAt !== undefined ? timestampOrNull(patch.dueAt, "Vencimiento") : existing.due_at;
      if (nextStartsAt && nextDueAt && Date.parse(nextDueAt) < Date.parse(nextStartsAt)) {
        throw new ApiError(400, "El vencimiento no puede ser anterior al inicio");
      }
    }
    const creatorOrManager = manager || existing.creator_profile_id === session.userId;

    const audit = async (row: CalendarActivityRow, eventType: string, payload: Record<string, unknown>) => {
      await client.query(
        `INSERT INTO calendar_activity_events (
           activity_id, empresa_id, actor_profile_id, event_type,
           previous_version, resulting_version, payload
         ) VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7::jsonb)`,
        [id, session.companyId, session.userId, eventType, expectedVersion, row.version, JSON.stringify(payload)],
      );
      return mapActivity(row);
    };

    if (command.type === "complete") {
      const note = String(command.note ?? "").trim();
      if (existing.requires_completion_note && !note) throw new ApiError(400, "La nota de cierre es obligatoria");
      const completed = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities
         SET workflow_status = 'completed', completion_note = $1,
             completed_at = now(), completed_by_profile_id = $2::uuid,
             version = version + 1, updated_at = now()
         WHERE id = $3::uuid AND empresa_id = $4 AND version = $5
         RETURNING *`,
        [note || null, session.userId, id, session.companyId, expectedVersion],
      );
      const row = completed.rows[0];
      if (!row) throw new ApiError(409, "La actividad fue modificada por otra persona. Actualiza la agenda e intenta de nuevo");
      const base = existing.starts_at || existing.due_at || existing.remind_at;
      const nextStart = base ? nextCalendarOccurrence(base, existing.recurrence) : null;
      if (nextStart) {
        const nextActivity = await client.query<{ id: string }>(
          `INSERT INTO calendar_activities (
             empresa_id, creator_profile_id, owner_profile_id, assignee_profile_id,
             kind, workflow_status, priority, title, description, starts_at, due_at,
             remind_at, recurrence, entity_type, entity_id, source_type, source_id,
             source_metadata, requires_completion_note
           ) VALUES (
             $1, $2::uuid, $3::uuid, $4::uuid, $5, 'planned', $6, $7, $8,
             $9::timestamptz, $10::timestamptz, $11::timestamptz, $12::jsonb,
             $13, $14, 'recurrence', $15, $16::jsonb, $17
           )
           ON CONFLICT (empresa_id, source_type, source_id)
             WHERE source_type IS NOT NULL AND source_id IS NOT NULL
           DO NOTHING
           RETURNING id`,
          [
            session.companyId, existing.creator_profile_id, existing.owner_profile_id, existing.assignee_profile_id,
            existing.kind, existing.priority, existing.title, existing.description,
            existing.starts_at ? shiftedTimestamp(existing.starts_at, base!, nextStart) : nextStart,
            shiftedTimestamp(existing.due_at, base!, nextStart), shiftedTimestamp(existing.remind_at, base!, nextStart),
            JSON.stringify(existing.recurrence), existing.entity_type, existing.entity_id,
            `${id}:${nextStart}`, JSON.stringify({ previousActivityId: id }), existing.requires_completion_note,
          ],
        );
        if (nextActivity.rows[0]) {
          await client.query(
            `INSERT INTO calendar_activity_events (
               activity_id, empresa_id, actor_profile_id, event_type, resulting_version, payload
             ) VALUES ($1::uuid, $2, $3::uuid, 'created', 1, $4::jsonb)`,
            [nextActivity.rows[0].id, session.companyId, session.userId, JSON.stringify({ source: "recurrence", previousActivityId: id })],
          );
        }
      }
      return audit(row, "completed", { note: note || null, nextOccurrenceAt: nextStart });
    }

    let result: { rows: CalendarActivityRow[] };
    let eventType: string = command.type;
    let payload: Record<string, unknown> = {};

    if (command.type === "start") {
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET workflow_status = 'in_progress', version = version + 1, updated_at = now()
         WHERE id = $1::uuid AND empresa_id = $2 AND version = $3 RETURNING *`,
        [id, session.companyId, expectedVersion],
      );
    } else if (command.type === "wait") {
      const followUpAt = timestampOrNull(command.followUpAt, "Seguimiento");
      if (!followUpAt || Date.parse(followUpAt) <= Date.now()) throw new ApiError(400, "El seguimiento debe tener una fecha futura");
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET workflow_status = 'waiting', due_at = $1::timestamptz,
           remind_at = $1::timestamptz, version = version + 1, updated_at = now()
         WHERE id = $2::uuid AND empresa_id = $3 AND version = $4 RETURNING *`,
        [followUpAt, id, session.companyId, expectedVersion],
      );
      payload = { followUpAt };
    } else if (command.type === "snooze") {
      const until = timestampOrNull(command.until, "Aviso");
      if (!until || Date.parse(until) <= Date.now()) throw new ApiError(400, "El nuevo aviso debe tener una fecha futura");
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET remind_at = $1::timestamptz,
           version = version + 1, updated_at = now()
         WHERE id = $2::uuid AND empresa_id = $3 AND version = $4 RETURNING *`,
        [until, id, session.companyId, expectedVersion],
      );
      payload = { until };
    } else if (command.type === "reschedule") {
      const dueAt = timestampOrNull(command.dueAt, "Vencimiento");
      const startsAt = timestampOrNull(command.startsAt, "Inicio");
      const remindAt = timestampOrNull(command.remindAt, "Aviso");
      if (!dueAt) throw new ApiError(400, "La nueva fecha es obligatoria");
      if (startsAt && Date.parse(dueAt) < Date.parse(startsAt)) throw new ApiError(400, "El vencimiento no puede ser anterior al inicio");
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET starts_at = $1::timestamptz, due_at = $2::timestamptz,
           remind_at = $3::timestamptz, workflow_status = 'planned', version = version + 1, updated_at = now()
         WHERE id = $4::uuid AND empresa_id = $5 AND version = $6 RETURNING *`,
        [startsAt, dueAt, remindAt, id, session.companyId, expectedVersion],
      );
      payload = { startsAt, dueAt, remindAt };
    } else if (command.type === "reassign") {
      if (!creatorOrManager) throw new ApiError(403, "Solo quien creó la actividad o un responsable de equipo puede reasignarla");
      if (!UUID_PATTERN.test(command.assigneeProfileId)) throw new ApiError(400, "Responsable invalido");
      const assignee = await client.query(
        `SELECT p.id FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario = p.id
         WHERE p.id = $1::uuid AND ue.empresa_id = $2 AND ue.activo = true AND p.active = true LIMIT 1`,
        [command.assigneeProfileId, session.companyId],
      );
      if (!assignee.rows[0]) throw new ApiError(404, "El responsable seleccionado ya no esta activo en esta empresa");
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET assignee_profile_id = $1::uuid, owner_profile_id = NULL, kind = 'delegated',
           version = version + 1, updated_at = now()
         WHERE id = $2::uuid AND empresa_id = $3 AND version = $4 RETURNING *`,
        [command.assigneeProfileId, id, session.companyId, expectedVersion],
      );
      payload = { assigneeProfileId: command.assigneeProfileId };
    } else if (command.type === "cancel") {
      if (!creatorOrManager) throw new ApiError(403, "Solo quien creó la actividad o un responsable de equipo puede cancelarla");
      const reason = String(command.reason ?? "").trim();
      if (!reason) throw new ApiError(400, "El motivo de cancelación es obligatorio");
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET workflow_status = 'cancelled', cancellation_reason = $1,
           cancelled_at = now(), cancelled_by_profile_id = $2::uuid,
           version = version + 1, updated_at = now()
         WHERE id = $3::uuid AND empresa_id = $4 AND version = $5 RETURNING *`,
        [reason, session.userId, id, session.companyId, expectedVersion],
      );
      payload = { reason };
    } else {
      result = await client.query<CalendarActivityRow>(
        `UPDATE calendar_activities SET title = COALESCE($1, title), description = COALESCE($2, description),
           priority = COALESCE($3, priority), starts_at = CASE WHEN $4::boolean THEN $5::timestamptz ELSE starts_at END,
           due_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE due_at END,
           remind_at = CASE WHEN $8::boolean THEN $9::timestamptz ELSE remind_at END,
           recurrence = COALESCE($10::jsonb, recurrence), version = version + 1, updated_at = now()
         WHERE id = $11::uuid AND empresa_id = $12 AND version = $13 RETURNING *`,
        [patch.title?.trim() || null, patch.description?.trim() ?? null, patch.priority ?? null,
          patch.startsAt !== undefined, timestampOrNull(patch.startsAt, "Inicio"), patch.dueAt !== undefined,
          timestampOrNull(patch.dueAt, "Vencimiento"), patch.remindAt !== undefined,
          timestampOrNull(patch.remindAt, "Aviso"), patch.recurrence ? JSON.stringify(validatedRecurrence(patch.recurrence)) : null,
          id, session.companyId, expectedVersion],
      );
      eventType = "edited";
      payload = { fields: Object.keys(patch) };
    }
    const row = result.rows[0];
    if (!row) throw new ApiError(409, "La actividad fue modificada por otra persona. Actualiza la agenda e intenta de nuevo");
    return audit(row, eventType, payload);
  });
}
