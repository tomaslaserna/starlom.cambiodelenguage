import Link from "next/link";
import { HomeCalendarRail } from "@/app/home-calendar-rail";
import { calendarPeriod } from "@/app/calendar/calendar-period";
import { HomeMonthCalendar } from "@/app/home-month-calendar";
import { ModulePage } from "@/components/module-page";
import { PwaInstallCard } from "@/components/pwa-install-card";
import { AppIcon, Card, StatCard, StatusBadge } from "@/components/ui";
import { normalizeRole, requireStaffSession } from "@/lib/auth";
import { listCalendarActivities, type CalendarActivity, type CalendarActivityView } from "@/lib/calendar-activities";
import { formatDateTime } from "@/lib/format";
import { localDateIso } from "@/lib/timezone";

const CALENDAR_VIEWS = new Set<CalendarActivityView>(["today", "upcoming", "team", "overdue", "history"]);
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function monthAnchor(value: string | undefined, today: string) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : today;
}

function viewFrom(value: string | undefined, canViewTeam: boolean): CalendarActivityView {
  const requested = (value || "today") as CalendarActivityView;
  if (!CALENDAR_VIEWS.has(requested)) return "today";
  return requested === "team" && !canViewTeam ? "today" : requested;
}

function activityTime(activity: CalendarActivity) {
  return activity.dueAt || activity.remindAt || activity.startsAt;
}

function agendaTone(activity: CalendarActivity) {
  if (activity.timingState === "overdue") return "danger" as const;
  if (activity.priority === "urgent") return "warning" as const;
  if (activity.kind === "system") return "info" as const;
  return "accent" as const;
}

function DetailedAgenda({ activities }: { activities: CalendarActivity[] }) {
  const visible = activities.filter(activityTime).slice(0, 12);
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5ebf4] px-4 py-4 sm:px-5">
        <div>
          <p className="erp-text-caption font-bold uppercase tracking-wide text-[#64748b]">Detalle de agenda</p>
          <h2 className="mt-1 text-xl font-black text-[#0f172a]">Próximos compromisos</h2>
        </div>
        <Link className="text-sm font-black text-[#1769e8] hover:underline" href="/?calendarView=upcoming">Ver todos</Link>
      </div>
      {visible.length ? (
        <div className="divide-y divide-[#e8edf4]">
          {visible.map((activity) => {
            const time = activityTime(activity)!;
            return (
              <article className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-5" key={activity.id}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={agendaTone(activity)}>{activity.kind === "system" ? "Sistema" : activity.assigneeProfileId ? "Delegada" : "Personal"}</StatusBadge>
                    <Link className="truncate font-black text-[#13213a] hover:text-[#1769e8]" href={activity.href ?? `/?calendarView=upcoming&activity=${activity.id}`}>{activity.title}</Link>
                  </div>
                  {activity.description ? <p className="mt-1 line-clamp-1 text-sm font-medium text-[#64748b]">{activity.description}</p> : null}
                </div>
                <div className="text-sm font-black text-[#33445f] sm:text-right">
                  {formatDateTime(time)}
                  <span className="mt-0.5 block text-xs font-semibold text-[#7b8799]">{activity.assigneeName || activity.ownerName || "Sin responsable"}</span>
                </div>
              </article>
            );
          })}
        </div>
      ) : <div className="px-5 py-10 text-center text-sm font-semibold text-[#64748b]">No hay compromisos próximos.</div>}
    </Card>
  );
}

export default async function Home({ searchParams = Promise.resolve({}) }: { searchParams?: SearchParams }) {
  const session = await requireStaffSession();
  const params = await searchParams;
  const today = localDateIso();
  const anchor = monthAnchor(single(params.month), today);
  const selectedDay = single(params.day);
  const period = calendarPeriod("month", anchor);
  const canViewTeam = ["administrador", "jefe"].includes(normalizeRole(session.role));
  const view = viewFrom(single(params.calendarView), canViewTeam);
  const selectedFilters = {
    view,
    activityId: single(params.activity),
    search: single(params.search),
    assigneeProfileId: single(params.assignee),
    ...(selectedDay && /^\d{4}-\d{2}-\d{2}$/.test(selectedDay)
      ? { from: `${selectedDay}T00:00:00-03:00`, to: `${selectedDay}T23:59:59-03:00` }
      : {}),
    limit: 250,
  };

  const [monthActivities, todayActivities, overdueActivities, upcomingActivities, selectedActivities] = await Promise.all([
    listCalendarActivities(session, { view: "upcoming", from: `${period.start}T00:00:00-03:00`, to: `${period.end}T23:59:59-03:00`, limit: 250 }),
    listCalendarActivities(session, { view: "today", limit: 250 }),
    listCalendarActivities(session, { view: "overdue", limit: 250 }),
    listCalendarActivities(session, { view: "upcoming", limit: 250 }),
    listCalendarActivities(session, selectedFilters),
  ]);

  const todayVisible = todayActivities.filter(activityTime);
  const pendingMine = [...overdueActivities, ...upcomingActivities]
    .filter((activity, index, rows) => rows.findIndex((candidate) => candidate.id === activity.id) === index);
  const delegatedOpen = pendingMine.filter((activity) =>
    activity.creatorProfileId === session.userId && activity.assigneeProfileId && activity.assigneeProfileId !== session.userId,
  );

  return (
    <ModulePage active="home" description="Tu agenda operativa, prioridades y tareas del equipo en un solo lugar." session={session} title="Inicio">
      <div className="grid gap-4">
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard className="!min-h-[6rem]" icon={<AppIcon className="h-5 w-5" name="calendar" />} label="Para hoy" tone="success" value={todayVisible.length} />
          <StatCard className="!min-h-[6rem]" icon={<AppIcon className="h-5 w-5" name="warning" />} label="Vencidas" tone="danger" value={overdueActivities.length} />
          <StatCard className="!min-h-[6rem]" icon={<AppIcon className="h-5 w-5" name="clock" />} label="Pendientes para vos" tone="accent" value={pendingMine.length} />
          <StatCard className="!min-h-[6rem]" icon={<AppIcon className="h-5 w-5" name="units" />} label="Delegadas abiertas" tone="info" value={delegatedOpen.length} />
        </section>

        <section className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)] xl:items-start">
          <HomeMonthCalendar activities={monthActivities} anchor={anchor} calendarView={view} selectedDay={selectedDay} today={today} />
          <HomeCalendarRail
            activities={selectedActivities}
            canViewTeam={canViewTeam}
            key={`${anchor}:${view}:${selectedDay ?? ""}:${selectedActivities.map((activity) => `${activity.id}:${activity.version}`).join(",")}`}
            month={anchor}
            view={view}
          />
        </section>

        <DetailedAgenda activities={upcomingActivities} />
        <PwaInstallCard />
      </div>
    </ModulePage>
  );
}
