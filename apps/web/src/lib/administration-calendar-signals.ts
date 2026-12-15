import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { readContracts } from "@/lib/administration-contracts";
import { isStaffRole, normalizeRole, type AuthSession } from "@/lib/auth";
import type { CalendarActivity, CalendarActivityFilters } from "@/lib/calendar-activities";
import { readCostObligations } from "@/lib/cost-obligations-core";
import { getDbPool, withCompanyContext } from "@/lib/db";
import { envValue } from "@/lib/env";
import { salaryCostSql } from "@/lib/operating-cost-source";
import type { PushEvent } from "@/lib/push-notification-events";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION, ADMIN_TREASURY_WRITE_PERMISSION, isFullAccessRole,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";

export type AdministrationHref =
  | `/administration/contracts?contract=${string}`
  | `/administration/obligations#obligation-${string}`
  | "/administration/treasury#echeqs"
  | `/administration/treasury?echeq=${string}#echeq-${string}`;

const key = (permission: { resource: string; action: string }) => permission.resource + "." + permission.action;
const payables = key(ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION);
const treasury = key(ADMIN_TREASURY_WRITE_PERMISSION);
type Source = {
  type: "installment" | "contract" | "salary" | "echeq";
  id: string;
  date: string;
  title: string;
  href: AdministrationHref;
};
type Signal = Source & { eventKey: string; day: string; body: string; recipients: ReadonlySet<string> };

// Batch the same grants as route-auth, without caching permissions between cron reads.
// Only direct profile grants may confer a sensitive permission on a regular role.
async function writers(tx: PoolClient, companyId: number, userId: string | null) {
  const { rows } = await tx.query<{
    id: string; role: string; permission: string; direct: boolean; roles: string[];
  }>(`
    SELECT p.id, COALESCE(ue.role::text,p.role::text) AS role, permission,
      EXISTS (SELECT 1 FROM profile_permissions pp JOIN app_permissions ap ON ap.key=pp.permission_key
               WHERE pp.empresa_id=ue.empresa_id AND pp.profile_id=p.id AND pp.permission_key=permission) AS direct,
      ARRAY(SELECT rp.role::text FROM role_permissions rp JOIN app_permissions ap ON ap.key=rp.permission_key
             WHERE rp.permission_key=permission AND ap.sensitive=false) AS roles
    FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario=p.id
    JOIN empresas e ON e.id=ue.empresa_id AND e.activa
    CROSS JOIN unnest($3::text[]) AS permissions(permission)
    WHERE ue.empresa_id=$1 AND ue.activo AND p.active AND ($2::uuid IS NULL OR p.id=$2)
    ORDER BY p.id`, [companyId, userId, [payables, treasury]]);
  const grants = new Map<string, Set<string>>();
  for (const row of rows) {
    const role = normalizeRole(row.role);
    if (!isStaffRole(role) || !(isFullAccessRole(role) || row.direct || row.roles.includes(role))) continue;
    const ids = grants.get(row.permission) ?? new Set<string>();
    ids.add(row.id);
    grants.set(row.permission, ids);
  }
  return grants;
}

async function openSources(tx: PoolClient, companyId: number, permissions: Map<string, Set<string>>, sourceType?: string) {
  const sources: Source[] = [];
  if (!permissions.size) return sources;
  // Check availability within this snapshot before referencing optional source columns.
  const { rows: [schema] } = await tx.query<{
    contracts: boolean; obligations: boolean; links: boolean; ledger: boolean; legacy: boolean;
  }>(`SELECT to_regclass('public.admin_contract_installments') IS NOT NULL
               AND bool_or(column_name='obligation_source_id') AS contracts,
             to_regclass('public.admin_cost_obligations') IS NOT NULL AS obligations,
             count(*) FILTER (WHERE column_name IN ('source_type','source_id')) = 2 AS links,
             to_regclass('public.admin_monthly_cost_ledger') IS NOT NULL AS ledger,
             to_regclass('public.costos_operativos') IS NOT NULL AS legacy
        FROM information_schema.columns
       WHERE table_schema='public' AND table_name='admin_outgoing_echeqs'`);
  if (permissions.has(payables) && schema.obligations && sourceType !== "echeq") {
    if (schema.contracts && sourceType !== "salary") {
      for (const contract of await readContracts(tx, companyId)) {
        // Cancelling the schedule leaves existing installment debt payable.
        if (contract.status === "draft") continue;
        const href = `/administration/contracts?contract=${contract.id}` as const;
        const last = contract.schedule.at(-1);
        for (const item of contract.schedule) {
          if (item.balanceCents === 0 || (item.status === "scheduled" && contract.status !== "active")) continue;
          // The contract and installment number stay stable across materialization.
          sources.push({ type: "installment", id: contract.id + ":" + item.number, date: item.dueDate,
            title: contract.name + " · Cuota " + item.number, href });
          if (item === last && contract.status === "active") {
            sources.push({ type: "contract", id: contract.id, date: item.dueDate,
              title: "Fin de contrato · " + contract.name, href });
          }
        }
      }
    }
    // Obligations writers need not have access to payroll details.
    if (!sourceType || sourceType === "salary") {
      for (const row of await readCostObligations(tx, companyId, schema.links)) {
        if (row.costId.startsWith("salary:") && row.balanceCents > 0) {
          sources.push({ type: "salary", id: row.id, date: row.dueDate, title: "Sueldo confirmado pendiente",
            href: `/administration/obligations#obligation-${row.id}` });
        }
      }
    }
  }
  if (permissions.has(treasury) && schema.obligations && schema.links && (!sourceType || sourceType === "echeq")) {
    const salarySource = salaryCostSql("source.cost_id", schema.ledger, schema.legacy);
    const { rows } = await tx.query<{ id: string; date: string; number: string | null }>(
      `SELECT e.id::text, e.due_date::text AS date,
              CASE WHEN ${salarySource} THEN NULL ELSE e.cheque_number END AS number
         FROM admin_outgoing_echeqs e
         LEFT JOIN admin_cost_obligations source ON source.empresa_id=e.empresa_id
           AND e.source_type='cost_obligation' AND source.id=e.source_id
        WHERE e.empresa_id=$1 AND e.status IN ('issued','accepted')`, [companyId]);
    const instruments: Source[] = [];
    const secret = envValue("STARLIM_SESSION_SECRET");
    for (const row of rows) {
      if (row.number === null) {
        // The obligation UUID may already be known from a previous reminder.
        // Never fall back to public inputs alone for protected instrument keys.
        if (!secret) continue;
        const id = createHmac("sha256", secret)
          .update(`administration:payroll-echeq:v1:${companyId}:${row.id}`).digest("base64url");
        instruments.push({ type: "echeq", id, date: row.date,
          title: "E-cheq pendiente", href: "/administration/treasury#echeqs" });
      } else {
        instruments.push({ type: "echeq", id: row.id, date: row.date,
          title: "E-cheq " + row.number, href: `/administration/treasury?echeq=${row.id}#echeq-${row.id}` });
      }
    }
    // Raw issuance order would place protected cheques between their visible neighbours.
    instruments.sort((a, b) => a.date.localeCompare(b.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    sources.push(...instruments);
  }
  return sources;
}

const dayMs = 86_400_000;
const leadDays = { contract: 30, installment: 7, salary: 0, echeq: 3 };

function readSignals(companyId: number, today: string, userId: string | null, deliveryKey?: string) {
  return withCompanyContext(companyId, async tx => {
    const permissions = await writers(tx, companyId, userId);
    const signals: Signal[] = [];
    const push = userId === null || deliveryKey !== undefined;
    for (const source of await openSources(tx, companyId, permissions, deliveryKey?.split(":")[2])) {
      const recipients = permissions.get(source.type === "echeq" ? treasury : payables);
      if (!recipients) continue;
      const emit = (day: string, milestone: string, body: string) => {
        if (push && day !== today) return;
        const eventKey = `administration:${companyId}:${source.type}:${source.id}:${milestone}:${day}`;
        if (deliveryKey && deliveryKey !== eventKey) return;
        signals.push({ ...source, day, eventKey, body, recipients });
      };
      // Treat date-only values as civil days, independent of the server timezone.
      const lead = leadDays[source.type];
      if (lead) {
        const day = new Date(Date.parse(source.date) - lead * dayMs).toISOString().slice(0, 10);
        emit(day, "before-" + lead, source.type === "contract" ? "Última cuota en 30 días." : `Vence en ${lead} días.`);
      }
      if (source.type === "contract") continue;
      emit(source.date, "due", source.date < today ? "Vencimiento pendiente." : "Vencimiento del día.");
      const overdue = (Date.parse(today) - Date.parse(source.date)) / dayMs;
      if (push && overdue > 0 && overdue % 5 === 0) {
        emit(today, "overdue", `Venció hace ${overdue} días y sigue pendiente.`);
      }
    }
    return signals;
  }, true);
}

// A previous network delivery can take long enough for this source or its recipient to change.
export async function isAdministrationPushCurrent(event: PushEvent, now: Date) {
  const signals = await readSignals(event.companyId, localDateIso(now), event.userId, event.eventKey);
  return signals.some(signal => signal.recipients.has(event.userId) && signal.eventKey === event.eventKey
    && signal.title === event.title && signal.body === event.body && signal.href === event.href);
}

export async function listAdministrationCalendarSignals(
  session: AuthSession, range: CalendarActivityFilters = {},
): Promise<CalendarActivity[]> {
  const view = range.view ?? "upcoming";
  if (!session.userId || range.activityId || range.assigneeProfileId || view === "history" || view === "team") return [];
  const today = localDateIso();
  const search = range.search?.trim().toLocaleLowerCase("es");
  const from = range.from ? Date.parse(range.from) : -Infinity;
  const to = range.to ? Date.parse(range.to) : Infinity;
  const activities: CalendarActivity[] = [];
  for (const signal of await readSignals(session.companyId, today, session.userId)) {
    const { day, title, body, href } = signal;
    const overdue = day < today;
    if (view === "today" && day !== today) continue;
    if (view === "overdue" && (!overdue || day !== signal.date)) continue;
    if (view === "upcoming" && !range.from && !range.to && overdue) continue;
    if (search && !(title + " " + body).toLocaleLowerCase("es").includes(search)) continue;
    const timestamp = Date.parse(day + "T09:00:00-03:00");
    if (timestamp < from || timestamp > to) continue;
    const at = new Date(timestamp).toISOString();
    activities.push({
      id: signal.eventKey, companyId: session.companyId, kind: "system", href, title, description: body,
      creatorProfileId: null, ownerProfileId: null, assigneeProfileId: null,
      creatorName: null, ownerName: null, assigneeName: null,
      workflowStatus: "planned", timingState: overdue && day === signal.date ? "overdue" : "scheduled",
      priority: "high", startsAt: null, dueAt: at, remindAt: at, recurrence: { type: "none" },
      entityType: null, entityId: signal.id, requiresCompletionNote: false, completionNote: null,
      completedAt: null, cancellationReason: null, cancelledAt: null, version: 1, createdAt: at, updatedAt: at,
    });
  }
  return activities;
}

export async function listAdministrationPushSignals(now: Date): Promise<PushEvent[]> {
  const today = localDateIso(now);
  const { rows } = await getDbPool().query<{ id: number }>("SELECT id FROM empresas WHERE activa ORDER BY id");
  const events: PushEvent[] = [];
  for (const company of rows) {
    const companyId = Number(company.id);
    const discovered = await readSignals(companyId, today, null);
    if (!discovered.length) continue;
    const candidates = new Set(discovered.map(signal => signal.eventKey));
    // Recheck all sources and writers in a separate, fresh read-only snapshot.
    for (const signal of await readSignals(companyId, today, null)) {
      if (!candidates.has(signal.eventKey)) continue;
      for (const userId of signal.recipients) {
        events.push({ companyId, userId, category: "calendar", eventKey: signal.eventKey,
          title: signal.title, body: signal.body, href: signal.href });
      }
    }
  }
  return events;
}
