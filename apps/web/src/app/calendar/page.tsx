import { CalendarWorkspace } from "@/app/calendar/calendar-workspace";
import { ModulePage } from "@/components/module-page";
import { normalizeRole, requireStaffSession } from "@/lib/auth";
import {
  listCalendarActivities,
  type CalendarActivityView,
} from "@/lib/calendar-activities";

const VIEWS = new Set<CalendarActivityView>(["today", "upcoming", "team", "overdue", "history"]);
const MODES = new Set(["agenda", "week", "month"]);

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CalendarPage({
  searchParams = Promise.resolve({}),
  crmMode = false,
}: {
  searchParams?: SearchParams;
  crmMode?: boolean;
}) {
  const session = await requireStaffSession();
  const params = await searchParams;
  const requestedView = single(params.view) as CalendarActivityView | undefined;
  const canViewTeam = ["administrador", "jefe"].includes(normalizeRole(session.role));
  const view = VIEWS.has(requestedView ?? "today") && (requestedView !== "team" || canViewTeam)
    ? requestedView ?? "today"
    : "today";
  const requestedMode = single(params.mode);
  const mode = MODES.has(requestedMode ?? "agenda") ? requestedMode ?? "agenda" : "agenda";
  const activities = await listCalendarActivities(session, {
    view,
    search: single(params.search),
    assigneeProfileId: single(params.assignee),
    from: single(params.from),
    to: single(params.to),
    limit: 250,
  });

  return (
    <ModulePage
      active={crmMode ? "crm-calendar" : "calendar"}
      description="Una agenda única para recordatorios, tareas delegadas, seguimientos y vencimientos."
      session={session}
      title={crmMode ? "CRM · Calendario" : "Calendario operativo"}
    >
      <CalendarWorkspace
        activities={activities}
        canViewTeam={canViewTeam}
        crmMode={crmMode}
        mode={mode as "agenda" | "week" | "month"}
        view={view}
      />
    </ModulePage>
  );
}

