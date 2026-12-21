import Link from "next/link";
import { calendarPeriod, shiftCalendarAnchor } from "@/app/calendar/calendar-period";
import { Card, cn } from "@/components/ui";
import type { CalendarActivity, CalendarActivityView } from "@/lib/calendar-activities";
import { BUSINESS_TIME_ZONE } from "@/lib/timezone";

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const monthFormatter = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

const mobileDateFormatter = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
});

function effectiveTime(activity: CalendarActivity) {
  return activity.dueAt || activity.remindAt || activity.startsAt;
}

function activityDate(activity: CalendarActivity) {
  const value = effectiveTime(activity);
  return value ? dateFormatter.format(new Date(value)) : null;
}

function monthLabel(anchor: string) {
  return monthFormatter.format(new Date(`${anchor.slice(0, 7)}-01T12:00:00Z`));
}

function monthHref(anchor: string, calendarView: CalendarActivityView) {
  return `/?month=${anchor}&calendarView=${calendarView}`;
}

function dayHref(date: string, anchor: string) {
  return `/?month=${anchor}&calendarView=upcoming&day=${date}`;
}

function activityHref(activity: CalendarActivity, anchor: string, calendarView: CalendarActivityView) {
  return activity.href ?? `/?month=${anchor}&calendarView=${calendarView}&activity=${activity.id}`;
}

function mobileDateLabel(date: string) {
  return mobileDateFormatter.format(new Date(`${date}T12:00:00Z`));
}

export function HomeMonthCalendar({ activities, anchor, calendarView, selectedDay, today }: {
  activities: CalendarActivity[];
  anchor: string;
  calendarView: CalendarActivityView;
  selectedDay?: string;
  today: string;
}) {
  const period = calendarPeriod("month", anchor);
  const activeMonth = anchor.slice(0, 7);
  const byDate = new Map<string, CalendarActivity[]>();
  for (const activity of activities) {
    const date = activityDate(activity);
    if (date) byDate.set(date, [...(byDate.get(date) ?? []), activity]);
  }
  const mobileAgendaDates = period.dates.filter((date) => date.startsWith(activeMonth) && (byDate.get(date)?.length ?? 0) > 0);

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5ebf4] px-4 py-4 sm:px-5">
        <div>
          <p className="erp-text-caption font-bold uppercase tracking-wide text-[#64748b]">Agenda mensual</p>
          <h2 className="mt-1 capitalize text-xl font-black text-[#0f172a]">{monthLabel(anchor)}</h2>
        </div>
        <nav aria-label="Navegar meses" className="flex items-center gap-2">
          <Link className="rounded-lg border border-[#d9e2ef] bg-white px-3 py-2 text-sm font-black text-[#475569] hover:border-[#2563eb] hover:text-[#1d4ed8]" href={monthHref(shiftCalendarAnchor("month", anchor, -1), calendarView)}>
            Anterior
          </Link>
          <Link className="rounded-lg border border-[#d9e2ef] bg-white px-3 py-2 text-sm font-black text-[#475569] hover:border-[#2563eb] hover:text-[#1d4ed8]" href={monthHref(shiftCalendarAnchor("month", anchor, 1), calendarView)}>
            Siguiente
          </Link>
        </nav>
      </div>

      <div className="sm:hidden">
        <div data-mobile-month-grid>
          <div className="grid grid-cols-7 border-b border-[#d9e2ef] bg-[#f8fafc]">
            {WEEKDAYS.map((day) => (
              <div className="py-2 text-center text-[10px] font-black uppercase text-[#64748b]" key={day}>{day.slice(0, 1)}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px bg-[#d9e2ef]">
            {period.dates.map((date) => {
              const rows = byDate.get(date) ?? [];
              const outsideMonth = !date.startsWith(activeMonth);
              const isToday = date === today;
              const isSelected = date === selectedDay;
              return (
                <Link
                  aria-label={`${mobileDateLabel(date)}${rows.length ? `, ${rows.length} actividades` : ""}`}
                  className={cn(
                    "relative flex min-h-12 items-center justify-center bg-white p-1 text-sm font-black",
                    outsideMonth && "bg-[#f8fafc] text-[#b5c0cf]",
                    isToday && "bg-[#eef4ff] text-[#1d4ed8]",
                    isSelected && "z-10 ring-2 ring-inset ring-[#1769e8]",
                  )}
                  href={dayHref(date, anchor)}
                  key={date}
                >
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", isToday && "bg-[#2563eb] text-white")}>{Number(date.slice(8, 10))}</span>
                  {rows.length ? <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#f59e0b] px-1 text-[9px] text-white">{rows.length}</span> : null}
                </Link>
              );
            })}
          </div>
        </div>

        <div data-mobile-month-agenda className="grid gap-3 border-t border-[#d9e2ef] p-3">
          {mobileAgendaDates.length ? mobileAgendaDates.map((date) => (
            <section className="rounded-xl border border-[#e5ebf4] bg-white p-3" key={date}>
              <h3 className="mb-2 capitalize text-sm font-black text-[#334155]">{mobileDateLabel(date)}</h3>
              <div className="grid gap-2">
                {(byDate.get(date) ?? []).map((row) => (
                  <Link
                    className={cn(
                      "rounded-lg px-3 py-2 text-sm font-bold",
                      row.timingState === "overdue"
                        ? "bg-[#fff1f0] text-[#b42318]"
                        : row.priority === "urgent"
                          ? "bg-[#fff7ed] text-[#b54708]"
                          : "bg-[#eef4ff] text-[#1d4ed8]",
                    )}
                    href={activityHref(row, anchor, calendarView)}
                    key={row.id}
                  >
                    {row.title}
                  </Link>
                ))}
              </div>
            </section>
          )) : (
            <p className="py-4 text-center text-sm font-semibold text-[#64748b]">No hay tareas cargadas para este mes.</p>
          )}
        </div>
      </div>

      <div className="hidden overflow-x-auto sm:block">
        <div className="min-w-[760px]">
          <div className="grid grid-cols-7 border-b border-[#d9e2ef] bg-[#f8fafc]">
            {WEEKDAYS.map((day) => (
              <div className="px-3 py-2 text-center text-xs font-black uppercase tracking-wide text-[#64748b]" key={day}>{day}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px bg-[#d9e2ef]">
            {period.dates.map((date) => {
              const rows = byDate.get(date) ?? [];
              const outsideMonth = !date.startsWith(activeMonth);
              const isToday = date === today;
              const isSelected = date === selectedDay;
              return (
                <section className={cn("min-h-24 bg-white p-2", outsideMonth && "bg-[#f8fafc]", isSelected && "relative z-10 ring-2 ring-inset ring-[#1769e8]")} key={date}>
                  <div className="flex items-center justify-between gap-2">
                    <Link className={cn(
                      "inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-sm font-black",
                      isToday ? "bg-[#2563eb] text-white" : outsideMonth ? "text-[#94a3b8]" : "text-[#334155]",
                    )} href={dayHref(date, anchor)}>{Number(date.slice(8, 10))}</Link>
                    {rows.length ? <span className="text-[11px] font-bold text-[#94a3b8]">{rows.length}</span> : null}
                  </div>
                  <div className="mt-1.5 grid gap-1">
                    {rows.slice(0, 3).map((row) => (
                      <Link
                        className={cn(
                          "block truncate rounded-md px-2 py-1 text-xs font-bold transition-colors",
                          row.timingState === "overdue"
                            ? "bg-[#fff1f0] text-[#b42318] hover:bg-[#fee4e2]"
                            : row.priority === "urgent"
                              ? "bg-[#fff7ed] text-[#b54708] hover:bg-[#ffead5]"
                              : "bg-[#eef4ff] text-[#1d4ed8] hover:bg-[#dbeafe]",
                        )}
                        href={activityHref(row, anchor, calendarView)}
                        key={row.id}
                        title={row.title}
                      >
                        {row.title}
                      </Link>
                    ))}
                    {rows.length > 3 ? (
                      <Link className="px-2 text-xs font-black text-[#64748b] hover:text-[#1d4ed8]" href={dayHref(date, anchor)}>
                        +{rows.length - 3} más
                      </Link>
                    ) : null}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
