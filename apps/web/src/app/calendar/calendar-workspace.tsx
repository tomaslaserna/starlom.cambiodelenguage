"use client";

import Link from "next/link";
import { Button, Card, StatusBadge, cn } from "@/components/ui";
import type { CalendarActivity, CalendarActivityView } from "@/lib/calendar-activities";

type CalendarMode = "agenda" | "week" | "month";

const viewLabels: Array<[CalendarActivityView, string]> = [
  ["today", "Hoy"],
  ["upcoming", "Próximos"],
  ["team", "Equipo"],
  ["overdue", "Vencidos"],
  ["history", "Historial"],
];

function effectiveTime(activity: CalendarActivity) {
  return activity.dueAt || activity.startsAt || activity.remindAt;
}

function localDate(value: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

function localTime(value: string) {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Cordoba",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function dayLabel(value: string) {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Cordoba",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${value}T12:00:00-03:00`));
}

function kindLabel(activity: CalendarActivity) {
  if (activity.kind === "system") return { label: "Sistema", tone: "warning" as const };
  if (activity.assigneeProfileId) return { label: "Delegada", tone: "accent" as const };
  return { label: "Personal", tone: "info" as const };
}

function priorityLabel(activity: CalendarActivity) {
  if (activity.priority === "urgent") return { label: "Urgente", tone: "danger" as const };
  if (activity.priority === "high") return { label: "Alta", tone: "warning" as const };
  return { label: "Normal", tone: "neutral" as const };
}

function openQuickCapture(date?: string) {
  window.dispatchEvent(new CustomEvent("starlim:calendar-open", { detail: { date } }));
}

function ActivityCard({ activity, overdue }: { activity: CalendarActivity; overdue: boolean }) {
  const kind = kindLabel(activity);
  const priority = priorityLabel(activity);
  const time = effectiveTime(activity);
  return (
    <article className="rounded-xl border border-[#d9e2ef] bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.04)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-2"><StatusBadge tone={kind.tone}>{kind.label}</StatusBadge><StatusBadge tone={priority.tone}>{priority.label}</StatusBadge>{activity.assigneeName ? <StatusBadge>{activity.assigneeName}</StatusBadge> : null}</div>
          <h3 className="mt-3 font-black text-[#0f172a]">{activity.title}</h3>
          {activity.description ? <p className="mt-1 text-sm font-medium text-[#64748b]">{activity.description}</p> : null}
        </div>
        {time ? <strong className="shrink-0 text-sm text-[#0f172a]">{localTime(time)}</strong> : null}
      </div>
      {overdue ? (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-[#e5ebf4] pt-3">
          <Button data-calendar-command="complete" size="sm">Completar</Button>
          <Button data-calendar-command="reschedule" size="sm" variant="secondary">Reprogramar</Button>
          <Button data-calendar-command="cancel" size="sm" variant="secondary">Cancelar</Button>
          <Button data-calendar-command="reassign" size="sm" variant="secondary">Reasignar</Button>
        </div>
      ) : (
        <details className="mt-3 sm:hidden"><summary className="cursor-pointer text-sm font-black text-[#2563eb]">… Acciones</summary><div className="mt-2 flex gap-2"><Button size="sm">Completar</Button><Button size="sm" variant="secondary">Reprogramar</Button></div></details>
      )}
    </article>
  );
}

function Agenda({ activities, overdue }: { activities: CalendarActivity[]; overdue: boolean }) {
  const timed = activities.filter((activity) => effectiveTime(activity));
  const withoutTime = activities.filter((activity) => !effectiveTime(activity));
  const groups = new Map<string, CalendarActivity[]>();
  for (const activity of timed) {
    const date = localDate(effectiveTime(activity)!);
    groups.set(date, [...(groups.get(date) ?? []), activity]);
  }
  return (
    <div className="grid gap-5">
      {[...groups.entries()].map(([date, rows]) => <section key={date}><div className="mb-2 flex items-center justify-between"><h2 className="capitalize font-black text-[#334155]">{dayLabel(date)}</h2><Button onClick={() => openQuickCapture(date)} size="sm" variant="secondary">+ Agendar</Button></div><div className="grid gap-2">{rows.map((activity) => <ActivityCard activity={activity} key={activity.id} overdue={overdue} />)}</div></section>)}
      {withoutTime.length ? <section><h2 className="mb-2 font-black text-[#334155]">Sin horario</h2><div className="grid gap-2">{withoutTime.map((activity) => <ActivityCard activity={activity} key={activity.id} overdue={overdue} />)}</div></section> : null}
    </div>
  );
}

function calendarDates(mode: Exclude<CalendarMode, "agenda">) {
  const today = new Date();
  const count = mode === "week" ? 7 : 35;
  const start = new Date(today);
  if (mode === "week") start.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  else start.setDate(1 - ((start.getDay() + 6) % 7));
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  });
}

function CalendarGrid({ activities, mode }: { activities: CalendarActivity[]; mode: Exclude<CalendarMode, "agenda"> }) {
  const dates = calendarDates(mode);
  return <div className={cn("grid overflow-hidden rounded-xl border border-[#d9e2ef] bg-[#d9e2ef] gap-px", mode === "week" ? "grid-cols-1 sm:grid-cols-7" : "grid-cols-2 sm:grid-cols-7")}>
    {dates.map((date) => { const rows = activities.filter((activity) => effectiveTime(activity) && localDate(effectiveTime(activity)!) === date); return <button className="min-h-28 bg-white p-3 text-left hover:bg-[#f4f8ff]" key={date} onClick={() => openQuickCapture(date)} type="button"><strong className="text-sm text-[#0f172a]">{date.slice(8, 10)}</strong><span className="mt-2 block text-xs font-bold text-[#64748b]">{rows.length ? `${rows.length} actividad${rows.length === 1 ? "" : "es"}` : "+ Agendar"}</span>{rows.slice(0, 2).map((row) => <span className="mt-1 block truncate rounded bg-[#eef4ff] px-1.5 py-1 text-xs font-bold text-[#1d4ed8]" key={row.id}>{row.title}</span>)}</button>; })}
  </div>;
}

export function CalendarWorkspace({
  activities,
  canViewTeam,
  crmMode,
  mode,
  view,
}: {
  activities: CalendarActivity[];
  canViewTeam: boolean;
  crmMode: boolean;
  mode: CalendarMode;
  view: CalendarActivityView;
}) {
  const base = crmMode ? "/crm/calendario" : "/calendar";
  const visibleViews = viewLabels.filter(([value]) => value !== "team" || canViewTeam);
  return <div className="grid gap-5">
    <Card className="p-3"><nav aria-label="Vistas de calendario" className="flex gap-2 overflow-x-auto">{visibleViews.map(([value, label]) => <Link className={cn("rounded-lg px-4 py-2 text-sm font-black whitespace-nowrap", view === value ? "bg-[#0b6cff] text-white" : "bg-[#f1f5f9] text-[#475569]")} href={`${base}?view=${value}`} key={value}>{label}</Link>)}</nav></Card>
    {crmMode ? <div className="rounded-xl border border-[#bfd4fb] bg-[#eef4ff] px-4 py-3 text-sm font-bold text-[#1d4ed8]">Vista CRM: podés vincular cada actividad a clientes y prospectos desde + Agendar.</div> : null}
    {view === "upcoming" ? <div className="flex gap-2">{(["agenda", "week", "month"] as CalendarMode[]).map((value) => <Link className={cn("rounded-lg border px-3 py-2 text-sm font-black", mode === value ? "border-[#2563eb] bg-[#eef4ff] text-[#1d4ed8]" : "border-[#d9e2ef] bg-white text-[#64748b]")} href={`${base}?view=upcoming&mode=${value}`} key={value}>{value === "agenda" ? "Agenda" : value === "week" ? "Semana" : "Mes"}</Link>)}</div> : null}
    {activities.length === 0 ? <Card className="grid place-items-center p-10 text-center"><div><h2 className="text-xl font-black text-[#0f172a]">No hay actividades en esta vista</h2><p className="mt-1 text-sm font-medium text-[#64748b]">Agendá el próximo paso ahora y evitá que quede suelto.</p><Button className="mt-4" onClick={() => openQuickCapture()} type="button">+ Agendar</Button></div></Card> : view === "upcoming" && mode !== "agenda" ? <CalendarGrid activities={activities} mode={mode} /> : <Agenda activities={activities} overdue={view === "overdue"} />}
  </div>;
}

