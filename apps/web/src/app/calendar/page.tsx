import { CalendarWorkspace } from "@/app/calendar/calendar-workspace";
import { calendarPeriod } from "@/app/calendar/calendar-period";
import { ModulePage } from "@/components/module-page";
import { redirect } from "next/navigation";
import { normalizeRole, requireStaffSession } from "@/lib/auth";
import {
  listCalendarActivities,
  listCalendarAssignees,
  type CalendarActivityView,
} from "@/lib/calendar-activities";

const VIEWS = new Set<CalendarActivityView>(["today", "upcoming", "team", "overdue", "history"]);
const MODES = new Set(["agenda", "week", "month"]);

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function calendarAnchor(value: string | undefined) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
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
  if (!crmMode) {
    const legacy = new URLSearchParams();
    const calendarView = single(params.view) ?? "today";
    legacy.set("calendarView", VIEWS.has(calendarView as CalendarActivityView) ? calendarView : "today");
    const anchor = single(params.anchor);
    if (anchor) legacy.set("month", anchor);
    const from = single(params.from);
    const day = from?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
    if (day) legacy.set("day", day);
    for (const key of ["activity", "search", "assignee"] as const) {
      const value = single(params[key]);
      if (value) legacy.set(key, value);
    }
    redirect(`/?${legacy.toString()}`);
  }
  const requestedView = single(params.view) as CalendarActivityView | undefined;
  const canViewTeam = ["administrador", "jefe"].includes(normalizeRole(session.role));
  const view = VIEWS.has(requestedView ?? "today") && (requestedView !== "team" || canViewTeam)
    ? requestedView ?? "today"
    : "today";
  const requestedMode = single(params.mode);
  const mode = MODES.has(requestedMode ?? "agenda") ? requestedMode ?? "agenda" : "agenda";
  const anchor = calendarAnchor(single(params.anchor));
  const period = view === "upcoming" && mode !== "agenda" ? calendarPeriod(mode as "week" | "month", anchor) : null;
  const from = single(params.from) ?? (period ? `${period.start}T00:00:00-03:00` : undefined);
  const to = single(params.to) ?? (period ? `${period.end}T23:59:59-03:00` : undefined);
  const refreshParams = new URLSearchParams({ view, limit: "250" });
  for (const [key, value] of Object.entries({
    activity: single(params.activity), search: single(params.search), assignee: single(params.assignee),
    from, to, mode, anchor,
  })) if (value) refreshParams.set(key, value);
  const [activities, assignees] = await Promise.all([
    listCalendarActivities(session, {
      activityId: single(params.activity),
      view,
      search: single(params.search),
      assigneeProfileId: single(params.assignee),
      from,
      to,
      limit: 250,
    }),
    listCalendarAssignees(session),
  ]);

  return (
    <ModulePage
      active={crmMode ? "crm-calendar" : "calendar"}
      description="Una agenda única para recordatorios, tareas delegadas, seguimientos y vencimientos."
      session={session}
      title={crmMode ? "CRM · Calendario" : "Calendario operativo"}
    >
      <CalendarWorkspace
        activeAssignee={single(params.assignee)}
        activeSearch={single(params.search)}
        activities={activities}
        anchor={anchor}
        assignees={assignees}
        canViewTeam={canViewTeam}
        crmMode={crmMode}
        currentUserId={session.userId}
        focusActivityId={single(params.activity)}
        key={`${view}:${mode}:${single(params.activity) ?? ""}`}
        mode={mode as "agenda" | "week" | "month"}
        refreshQuery={refreshParams.toString()}
        view={view}
      />
    </ModulePage>
  );
}
