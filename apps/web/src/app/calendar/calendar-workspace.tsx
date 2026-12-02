"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Card, Select, StatusBadge, cn } from "@/components/ui";
import type { CalendarActivity, CalendarActivityCommand, CalendarActivityView } from "@/lib/calendar-activities";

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

function ActivityCard({ activity, actionsEnabled, assignees, canReassign, focused, onCommand }: {
  activity: CalendarActivity;
  actionsEnabled: boolean;
  assignees: Array<{ id: string; name: string }>;
  canReassign: boolean;
  focused: boolean;
  onCommand: (activity: CalendarActivity, command: CalendarActivityCommand) => void;
}) {
  const kind = kindLabel(activity);
  const priority = priorityLabel(activity);
  const time = effectiveTime(activity);
  const canAct = actionsEnabled && !["completed", "cancelled"].includes(activity.workflowStatus);
  const [reassigning, setReassigning] = useState(false);
  const [nextAssignee, setNextAssignee] = useState(activity.assigneeProfileId ?? "");
  const complete = () => {
    const note = activity.requiresCompletionNote ? window.prompt("Nota de cierre") : window.prompt("Nota de cierre (opcional)");
    if (note === null || (activity.requiresCompletionNote && !note.trim())) return;
    onCommand(activity, { type: "complete", note });
  };
  const reschedule = () => {
    const value = window.prompt("Nueva fecha y hora (AAAA-MM-DDTHH:MM)", time ? localDate(time) + "T" + localTime(time).replace(" h", "") : "");
    if (!value) return;
    const date = new Date(`${value}:00-03:00`);
    if (Number.isNaN(date.getTime())) return;
    onCommand(activity, { type: "reschedule", startsAt: date.toISOString(), dueAt: date.toISOString(), remindAt: date.toISOString() });
  };
  const cancel = () => {
    const reason = window.prompt("Motivo de cancelación");
    if (reason?.trim()) onCommand(activity, { type: "cancel", reason: reason.trim() });
  };
  const wait = () => {
    const value = window.prompt("Volver a revisar (AAAA-MM-DDTHH:MM)", time ? localDate(time) + "T" + localTime(time).replace(" h", "") : "");
    if (!value) return;
    const date = new Date(`${value}:00-03:00`);
    if (Number.isNaN(date.getTime())) return;
    onCommand(activity, { type: "wait", followUpAt: date.toISOString() });
  };
  const snooze = (minutes: number) => {
    const until = new Date();
    until.setMinutes(until.getMinutes() + minutes);
    onCommand(activity, { type: "snooze", until: until.toISOString() });
  };
  const actionButtons = (className: string) => (
    <div className={className}>
      {activity.workflowStatus === "planned" ? <Button data-calendar-command="start" onClick={() => onCommand(activity, { type: "start" })} size="sm" variant="secondary">Iniciar</Button> : null}
      <Button data-calendar-command="complete" onClick={complete} size="sm">Completar</Button>
      <Button data-calendar-command="snooze" onClick={() => snooze(60)} size="sm" variant="secondary">Posponer 1 h</Button>
      <Button data-calendar-command="wait" onClick={wait} size="sm" variant="secondary">Esperando</Button>
      <Button data-calendar-command="reschedule" onClick={reschedule} size="sm" variant="secondary">Reprogramar</Button>
      <Button data-calendar-command="cancel" onClick={cancel} size="sm" variant="secondary">Cancelar</Button>
      {canReassign ? <Button data-calendar-command="reassign" onClick={() => setReassigning((value) => !value)} size="sm" variant="secondary">Reasignar</Button> : null}
    </div>
  );
  return (
    <article className={cn("rounded-xl border bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.04)]", focused ? "border-[#2563eb] ring-2 ring-[#bfdbfe]" : "border-[#d9e2ef]")} id={`activity-${activity.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-2"><StatusBadge tone={kind.tone}>{kind.label}</StatusBadge><StatusBadge tone={priority.tone}>{priority.label}</StatusBadge>{activity.assigneeName ? <StatusBadge>{activity.assigneeName}</StatusBadge> : null}</div>
          <h3 className="mt-3 font-black text-[#0f172a]">{activity.title}</h3>
          {activity.description ? <p className="mt-1 text-sm font-medium text-[#64748b]">{activity.description}</p> : null}
        </div>
        {time ? <strong className="shrink-0 text-sm text-[#0f172a]">{localTime(time)}</strong> : null}
      </div>
      {canAct ? <>{actionButtons("mt-4 hidden flex-wrap gap-2 border-t border-[#e5ebf4] pt-3 sm:flex")}<details className="mt-3 sm:hidden"><summary className="cursor-pointer text-sm font-black text-[#2563eb]">… Acciones</summary>{actionButtons("mt-2 flex flex-wrap gap-2")}</details>{reassigning && canReassign ? <span className="mt-3 flex min-w-64 gap-2"><Select aria-label="Nuevo responsable" onChange={(event) => setNextAssignee(event.target.value)} value={nextAssignee}><option value="">Elegir responsable</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</Select><Button disabled={!nextAssignee} onClick={() => { onCommand(activity, { type: "reassign", assigneeProfileId: nextAssignee }); setReassigning(false); }} size="sm">Confirmar</Button></span> : null}</> : null}
    </article>
  );
}

function Agenda({ activities, actionsEnabled, assignees, canReassign, focusActivityId, onCommand }: { activities: CalendarActivity[]; actionsEnabled: boolean; assignees: Array<{ id: string; name: string }>; canReassign: boolean; focusActivityId?: string; onCommand: (activity: CalendarActivity, command: CalendarActivityCommand) => void }) {
  const timed = activities.filter((activity) => effectiveTime(activity));
  const withoutTime = activities.filter((activity) => !effectiveTime(activity));
  const groups = new Map<string, CalendarActivity[]>();
  for (const activity of timed) {
    const date = localDate(effectiveTime(activity)!);
    groups.set(date, [...(groups.get(date) ?? []), activity]);
  }
  return (
    <div className="grid gap-5">
      {[...groups.entries()].map(([date, rows]) => <section key={date}><div className="mb-2 flex items-center justify-between"><h2 className="capitalize font-black text-[#334155]">{dayLabel(date)}</h2><Button onClick={() => openQuickCapture(date)} size="sm" variant="secondary">+ Agendar</Button></div><div className="grid gap-2">{rows.map((activity) => <ActivityCard actionsEnabled={actionsEnabled} activity={activity} assignees={assignees} canReassign={canReassign} focused={focusActivityId === activity.id} key={activity.id} onCommand={onCommand} />)}</div></section>)}
      {withoutTime.length ? <section><h2 className="mb-2 font-black text-[#334155]">Sin horario</h2><div className="grid gap-2">{withoutTime.map((activity) => <ActivityCard actionsEnabled={actionsEnabled} activity={activity} assignees={assignees} canReassign={canReassign} focused={focusActivityId === activity.id} key={activity.id} onCommand={onCommand} />)}</div></section> : null}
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
  assignees,
  canViewTeam,
  crmMode,
  focusActivityId,
  mode,
  view,
}: {
  activities: CalendarActivity[];
  assignees: Array<{ id: string; name: string }>;
  canViewTeam: boolean;
  crmMode: boolean;
  focusActivityId?: string;
  mode: CalendarMode;
  view: CalendarActivityView;
}) {
  const [items, setItems] = useState(activities);
  const [message, setMessage] = useState("");
  const base = crmMode ? "/crm/calendario" : "/calendar";
  const visibleViews = viewLabels.filter(([value]) => value !== "team" || canViewTeam);
  const refresh = async () => {
    const activityQuery = focusActivityId ? `&activity=${encodeURIComponent(focusActivityId)}` : "";
    const response = await fetch(`/api/calendar/activities?view=${view}${activityQuery}`, { cache: "no-store" });
    const body = await response.json() as { data?: CalendarActivity[] };
    if (body.data) setItems(body.data);
  };
  const runCommand = async (activity: CalendarActivity, command: CalendarActivityCommand) => {
    setMessage("");
    const response = await fetch(`/api/calendar/activities/${activity.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: activity.version, command }),
    });
    const body = await response.json() as { data?: CalendarActivity; error?: string };
    if (response.status === 409) {
      await refresh();
      setMessage("La actividad cambió mientras la editabas. Actualizamos la agenda para que revises el estado actual.");
      return;
    }
    if (!response.ok || !body.data) { setMessage(body.error || "No pudimos actualizar la actividad"); return; }
    if (["completed", "cancelled"].includes(body.data.workflowStatus) && view !== "history") setItems((current) => current.filter((item) => item.id !== body.data!.id));
    else setItems((current) => current.map((item) => item.id === body.data!.id ? body.data! : item));
    setMessage("Actividad actualizada.");
  };
  return <div className="grid gap-5">
    <Card className="p-3"><nav aria-label="Vistas de calendario" className="flex gap-2 overflow-x-auto">{visibleViews.map(([value, label]) => <Link className={cn("rounded-lg px-4 py-2 text-sm font-black whitespace-nowrap", view === value ? "bg-[#0b6cff] text-white" : "bg-[#f1f5f9] text-[#475569]")} href={`${base}?view=${value}`} key={value}>{label}</Link>)}</nav></Card>
    {crmMode ? <div className="rounded-xl border border-[#bfd4fb] bg-[#eef4ff] px-4 py-3 text-sm font-bold text-[#1d4ed8]">Vista CRM: podés vincular cada actividad a clientes y prospectos desde + Agendar.</div> : null}
    {view === "upcoming" ? <div className="flex gap-2">{(["agenda", "week", "month"] as CalendarMode[]).map((value) => <Link className={cn("rounded-lg border px-3 py-2 text-sm font-black", mode === value ? "border-[#2563eb] bg-[#eef4ff] text-[#1d4ed8]" : "border-[#d9e2ef] bg-white text-[#64748b]")} href={`${base}?view=upcoming&mode=${value}`} key={value}>{value === "agenda" ? "Agenda" : value === "week" ? "Semana" : "Mes"}</Link>)}</div> : null}
    {message ? <p aria-live="polite" className="rounded-lg border border-[#bfd4fb] bg-[#eef4ff] px-4 py-3 text-sm font-bold text-[#1d4ed8]">{message}</p> : null}
    {items.length === 0 ? <Card className="grid place-items-center p-10 text-center"><div><h2 className="text-xl font-black text-[#0f172a]">No hay actividades en esta vista</h2><p className="mt-1 text-sm font-medium text-[#64748b]">Agendá el próximo paso ahora y evitá que quede suelto.</p><Button className="mt-4" onClick={() => openQuickCapture()} type="button">+ Agendar</Button></div></Card> : view === "upcoming" && mode !== "agenda" && !focusActivityId ? <CalendarGrid activities={items} mode={mode} /> : <Agenda actionsEnabled={view !== "history"} activities={items} assignees={assignees} canReassign={canViewTeam} focusActivityId={focusActivityId} onCommand={runCommand} />}
  </div>;
}

