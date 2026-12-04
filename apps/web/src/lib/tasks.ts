import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import {
  createCalendarActivity,
  createCalendarActivityWithClient,
  updateCalendarActivity,
  type CalendarActivity,
  type CalendarPriority,
  type CalendarRecurrence,
} from "@/lib/calendar-activities";
import type { PoolClient } from "pg";
import { queryWithCompanyContext } from "@/lib/db";
import { textField, type RequestBody } from "@/lib/request-body";

const PRIORITIES = new Set(["urgente", "alta", "normal"]);
const RECURRENCE_TYPES = new Set(["unica", "diaria", "semanal", "mensual"]);

function dateTimeOrNull(value: string) {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp).toISOString();
}

function taskStatus(priority: string, deadline: string | null, completed = false) {
  if (completed) return "completado";
  if (deadline && Date.parse(deadline) < Date.now()) return "vencido";
  return priority;
}

function canonicalPriority(priority: string): CalendarPriority {
  if (priority === "urgente") return "urgent";
  if (priority === "alta") return "high";
  return "normal";
}

function legacyPriority(priority: CalendarPriority) {
  if (priority === "urgent") return "urgente";
  if (priority === "high") return "alta";
  return "normal";
}

function taskInputFromBody(body: RequestBody) {
  const title = textField(body, "title") || textField(body, "titulo");
  if (!title) throw new ApiError(400, "El titulo es obligatorio");
  const priority = textField(body, "priority") || textField(body, "prioridad") || "normal";
  const recurrenceType = textField(body, "recurrenceType") || textField(body, "recurrencia_tipo") || "unica";
  const recurrenceDayMonth = Number(body.recurrenceDayMonth ?? body.recurrencia_dia_mes ?? 0);
  const recurrenceDayWeek = Number(body.recurrenceDayWeek ?? body.recurrencia_dia_semana ?? -1);
  const recurrenceTime = textField(body, "recurrenceTime") || textField(body, "recurrencia_hora");
  return {
    title,
    description: textField(body, "description") || textField(body, "descripcion"),
    priority: PRIORITIES.has(priority) ? priority : "normal",
    deadline: dateTimeOrNull(textField(body, "deadline") || textField(body, "fecha_limite")),
    sendAt: dateTimeOrNull(textField(body, "sendAt") || textField(body, "fecha_envio")),
    assignedTo: textField(body, "assignedTo") || textField(body, "asignado_a"),
    recurrenceType: (RECURRENCE_TYPES.has(recurrenceType) ? recurrenceType : "unica") as "unica" | "diaria" | "semanal" | "mensual",
    recurrenceDayMonth: Number.isInteger(recurrenceDayMonth) && recurrenceDayMonth >= 1 && recurrenceDayMonth <= 31 ? recurrenceDayMonth : null,
    recurrenceDayWeek: Number.isInteger(recurrenceDayWeek) && recurrenceDayWeek >= 0 && recurrenceDayWeek <= 6 ? recurrenceDayWeek : null,
    recurrenceTime: /^\d{2}:\d{2}$/.test(recurrenceTime) ? recurrenceTime : null,
  };
}

function canonicalRecurrence(input: ReturnType<typeof taskInputFromBody>): CalendarRecurrence {
  const type = ({ unica: "none", diaria: "daily", semanal: "weekly", mensual: "monthly" } as const)[input.recurrenceType];
  return { type, dayOfMonth: input.recurrenceDayMonth, dayOfWeek: input.recurrenceDayWeek, time: input.recurrenceTime };
}

type TaskFacadeRow = {
  id: string;
  creator_profile_id: string | null;
  owner_profile_id: string | null;
  assignee_profile_id: string | null;
  title: string;
  description: string;
  priority: CalendarPriority;
  workflow_status: string;
  due_at: string | null;
  created_at: string;
  completion_note: string | null;
  completed_at: string | null;
  creator_username: string | null;
  assignee_username: string | null;
};

export async function listTaskAssignees(session: AuthSession): Promise<string[]> {
  const result = await queryWithCompanyContext<{ usuario: string }>(
    session.companyId,
    `SELECT COALESCE(NULLIF(p.username, ''), p.email) AS usuario
     FROM profiles p
     JOIN usuario_empresa ue ON ue.id_usuario = p.id
     WHERE ue.empresa_id = $1 AND ue.activo = true AND p.active = true
       AND p.id <> $2::uuid
       AND COALESCE(ue.role::text, p.role::text, '') NOT IN ('Minorista','Mayorista')
     ORDER BY usuario ASC`,
    [session.companyId, session.userId],
  );
  return result.rows.map((row) => row.usuario).filter(Boolean);
}

export async function listTasks(session: AuthSession, search = "", order = "prioridad") {
  const like = `%${search.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
  const result = await queryWithCompanyContext<TaskFacadeRow>(
    session.companyId,
    `SELECT a.id::text, a.creator_profile_id, a.owner_profile_id, a.assignee_profile_id,
            a.title, a.description, a.priority, a.workflow_status,
            a.due_at::text, a.created_at::text, a.completion_note, a.completed_at::text,
            COALESCE(pc.username, pc.email) AS creator_username,
            COALESCE(pa.username, pa.email) AS assignee_username
     FROM calendar_activities a
     LEFT JOIN profiles pc ON pc.id = a.creator_profile_id
     LEFT JOIN profiles pa ON pa.id = a.assignee_profile_id
     WHERE a.empresa_id = $1
       AND (a.owner_profile_id = $2::uuid OR a.creator_profile_id = $2::uuid OR a.assignee_profile_id = $2::uuid)
       AND a.workflow_status NOT IN ('completed', 'cancelled')
       AND (
         COALESCE(a.due_at, a.remind_at, a.starts_at) IS NULL
         OR COALESCE(a.due_at, a.remind_at, a.starts_at) > now() - interval '7 days'
       )
       AND ($3 = '' OR a.title ILIKE $4 ESCAPE '\\')
     ORDER BY
       CASE WHEN $5 = 'reciente' THEN 0 ELSE CASE a.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END END,
       a.created_at DESC`,
    [session.companyId, session.userId, search, like, order],
    { cache: false },
  );
  const mapped = result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    priority: legacyPriority(row.priority),
    createdAt: row.created_at,
    deadline: row.due_at,
    status: taskStatus(legacyPriority(row.priority), row.due_at, row.workflow_status === "completed"),
    completed: false,
    completionMessage: row.completion_note ?? "",
    completedAt: row.completed_at,
    assignedBy: row.creator_username ?? "",
    assignedTo: row.assignee_username ?? "",
    creatorProfileId: row.creator_profile_id,
    ownerProfileId: row.owner_profile_id,
    assigneeProfileId: row.assignee_profile_id,
  }));
  return {
    personal: mapped.filter((task) => task.ownerProfileId === session.userId && !task.assigneeProfileId),
    received: mapped.filter((task) => task.assigneeProfileId === session.userId && task.creatorProfileId !== session.userId),
    assigned: mapped.filter((task) => task.creatorProfileId === session.userId && Boolean(task.assigneeProfileId)),
  };
}

export async function createTask(session: AuthSession, body: RequestBody) {
  return createTaskInternal(session, body);
}

export async function createTaskWithClient(session: AuthSession, body: RequestBody, client: PoolClient) {
  return createTaskInternal(session, body, client);
}

async function createTaskInternal(session: AuthSession, body: RequestBody, client?: PoolClient) {
  const input = taskInputFromBody(body);
  let assigneeProfileId: string | null = null;
  if (input.assignedTo) {
    const sql = `WITH candidates AS (
         SELECT p.id::text,
                CASE
                  WHEN lower(btrim(COALESCE(NULLIF(p.username, ''), p.email))) = lower(btrim($2))
                    OR lower(btrim(p.email)) = lower(btrim($2))
                    OR lower(btrim(COALESCE(p.full_name, ''))) = lower(btrim($2)) THEN 0
                  ELSE 1
                END AS match_rank
         FROM profiles p
         JOIN usuario_empresa ue ON ue.id_usuario = p.id
         WHERE ue.empresa_id = $1 AND ue.activo = true AND p.active = true
           AND (
             lower(btrim(COALESCE(NULLIF(p.username, ''), p.email))) = lower(btrim($2))
             OR lower(btrim(p.email)) = lower(btrim($2))
             OR lower(btrim(COALESCE(p.full_name, ''))) = lower(btrim($2))
             OR lower(btrim(COALESCE(NULLIF(p.username, ''), p.email))) LIKE lower(btrim($2)) || '%'
             OR lower(btrim(COALESCE(p.full_name, ''))) LIKE lower(btrim($2)) || '%'
           )
       )
       SELECT id FROM candidates
       WHERE match_rank = (SELECT MIN(match_rank) FROM candidates)
       ORDER BY id
       LIMIT 2`;
    const assignee = client
      ? await client.query<{ id: string }>(sql, [session.companyId, input.assignedTo])
      : await queryWithCompanyContext<{ id: string }>(session.companyId, sql, [session.companyId, input.assignedTo], { cache: false });
    if (assignee.rows.length > 1) throw new ApiError(409, "Hay más de un responsable que coincide con ese nombre; indicá el nombre completo");
    assigneeProfileId = assignee.rows[0]?.id ?? null;
    if (!assigneeProfileId) throw new ApiError(404, "El responsable seleccionado ya no esta activo en esta empresa");
  }
  const draft = {
    kind: assigneeProfileId ? "delegated" : "reminder",
    title: input.title,
    description: input.description,
    priority: canonicalPriority(input.priority),
    dueAt: input.deadline,
    remindAt: input.sendAt,
    assigneeProfileId,
    recurrence: canonicalRecurrence(input),
    requiresCompletionNote: Boolean(assigneeProfileId),
  } as const;
  const activity = client
    ? await createCalendarActivityWithClient(session, draft, client)
    : await createCalendarActivity(session, draft);
  return { id: activity.id, type: assigneeProfileId ? "assigned" : "personal" };
}

export function completionInputFromBody(body: RequestBody) {
  return { message: textField(body, "message") || textField(body, "mensaje") };
}

export async function completeTask(session: AuthSession, id: string, input: ReturnType<typeof completionInputFromBody>) {
  const result = await queryWithCompanyContext<Pick<CalendarActivity, "id" | "version" | "kind">>(
    session.companyId,
    `SELECT id::text, version, kind
     FROM calendar_activities
     WHERE id = $1::uuid AND empresa_id = $2
       AND (owner_profile_id = $3::uuid OR creator_profile_id = $3::uuid OR assignee_profile_id = $3::uuid)
       AND workflow_status NOT IN ('completed', 'cancelled')
     LIMIT 1`,
    [id, session.companyId, session.userId],
    { cache: false },
  );
  const activity = result.rows[0];
  if (!activity) throw new ApiError(404, "Tarea no encontrada o no autorizada");
  await updateCalendarActivity(session, id, Number(activity.version), { type: "complete", note: input.message });
  return { id, type: activity.kind === "reminder" ? "personal" : "assigned" };
}
