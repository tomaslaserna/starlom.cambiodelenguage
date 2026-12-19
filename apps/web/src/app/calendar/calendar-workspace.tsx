"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input, Select, StatusBadge, Textarea, cn } from "@/components/ui";
import type { CalendarActivity, CalendarActivityCommand, CalendarActivityView } from "@/lib/calendar-activities";
import { calendarPeriod, shiftCalendarAnchor } from "@/app/calendar/calendar-period";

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

function localDateTimeInput(value: string | null) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function localInputToIso(value: string) {
  if (!value) return null;
  const date = new Date(`${value}:00-03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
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

function ActivityCard({ activity, activityHref, actionsEnabled, assignees, canReassign, currentUserId, focused, onCommand }: {
  activity: CalendarActivity;
  activityHref: string;
  actionsEnabled: boolean;
  assignees: Array<{ id: string; name: string }>;
  canReassign: boolean;
  currentUserId: string;
  focused: boolean;
  onCommand: (activity: CalendarActivity, command: CalendarActivityCommand) => void;
}) {
  const kind = kindLabel(activity);
  const priority = priorityLabel(activity);
  const time = effectiveTime(activity);
  const canAct = actionsEnabled && !activity.href && !["completed", "cancelled"].includes(activity.workflowStatus);
  const canManage = canReassign || activity.creatorProfileId === currentUserId;
  const canReassignActivity = canManage;
  const [reassigning, setReassigning] = useState(false);
  const [nextAssignee, setNextAssignee] = useState(activity.assigneeProfileId ?? "");
  const [actionMode, setActionMode] = useState<null | "complete" | "wait" | "reschedule" | "cancel" | "edit">(null);
  const [actionText, setActionText] = useState("");
  const [actionDate, setActionDate] = useState(localDateTimeInput(time));
  const [editTitle, setEditTitle] = useState(activity.title);
  const [editDescription, setEditDescription] = useState(activity.description);
  const [editPriority, setEditPriority] = useState(activity.priority);
  const openAction = (next: typeof actionMode) => {
    setActionText("");
    setActionDate(localDateTimeInput(time));
    setActionMode((current) => current === next ? null : next);
  };
  const submitAction = () => {
    if (actionMode === "complete") {
      if (activity.requiresCompletionNote && !actionText.trim()) return;
      onCommand(activity, { type: "complete", note: actionText.trim() || undefined });
    } else if (actionMode === "cancel") {
      if (!actionText.trim()) return;
      onCommand(activity, { type: "cancel", reason: actionText.trim() });
    } else if (actionMode === "wait" || actionMode === "reschedule") {
      const iso = localInputToIso(actionDate);
      if (!iso) return;
      onCommand(activity, actionMode === "wait"
        ? { type: "wait", followUpAt: iso }
        : { type: "reschedule", startsAt: iso, dueAt: iso, remindAt: iso });
    } else if (actionMode === "edit") {
      if (!editTitle.trim()) return;
      const iso = actionDate ? localInputToIso(actionDate) : null;
      onCommand(activity, { type: "edit", patch: {
        title: editTitle.trim(), description: editDescription.trim(), priority: editPriority,
        ...(iso ? { startsAt: iso, dueAt: iso, remindAt: iso } : {}),
      } });
    }
    setActionMode(null);
  };
  const snooze = (minutes: number) => {
    const until = new Date();
    until.setMinutes(until.getMinutes() + minutes);
    onCommand(activity, { type: "snooze", until: until.toISOString() });
  };
  const snoozeUntilTomorrow = () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    onCommand(activity, { type: "snooze", until: tomorrow.toISOString() });
  };
  const actionButtons = (className: string) => (
    <div className={className}>
      {activity.workflowStatus === "planned" ? <Button data-calendar-command="start" onClick={() => onCommand(activity, { type: "start" })} size="sm" variant="secondary">Iniciar</Button> : null}
      <Button data-calendar-command="complete" onClick={() => openAction("complete")} size="sm">Completar</Button>
      <Button data-calendar-command="snooze-15" onClick={() => snooze(15)} size="sm" variant="secondary">Posponer 15 min</Button>
      <Button data-calendar-command="snooze" onClick={() => snooze(60)} size="sm" variant="secondary">Posponer 1 h</Button>
      <Button data-calendar-command="snooze-tomorrow" onClick={snoozeUntilTomorrow} size="sm" variant="secondary">Posponer hasta mañana</Button>
      <Button data-calendar-command="wait" onClick={() => openAction("wait")} size="sm" variant="secondary">Esperando</Button>
      <Button data-calendar-command="reschedule" onClick={() => openAction("reschedule")} size="sm" variant="secondary">Reprogramar</Button>
      {canManage ? <Button data-calendar-command="edit" onClick={() => openAction("edit")} size="sm" variant="secondary">Editar actividad</Button> : null}
      {canManage ? <Button data-calendar-command="cancel" onClick={() => openAction("cancel")} size="sm" variant="secondary">Cancelar</Button> : null}
      {canReassignActivity ? <Button data-calendar-command="reassign" onClick={() => setReassigning((value) => !value)} size="sm" variant="secondary">Reasignar</Button> : null}
    </div>
  );
  return (
    <article className={cn("rounded-xl border bg-white p-4 shadow-[0_8px_24px_rgba(15,23,42,.04)]", focused ? "border-[#2563eb] ring-2 ring-[#bfdbfe]" : "border-[#d9e2ef]")} id={`activity-${activity.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-2"><StatusBadge tone={kind.tone}>{kind.label}</StatusBadge><StatusBadge tone={priority.tone}>{priority.label}</StatusBadge>{activity.assigneeName ? <StatusBadge>{activity.assigneeName}</StatusBadge> : null}</div>
          <h3 className="mt-3 font-black text-[#0f172a]"><Link className="hover:text-[#0b6cff]" href={activity.href ?? activityHref}>{activity.title}</Link></h3>
          {activity.description ? <p className="mt-1 text-sm font-medium text-[#64748b]">{activity.description}</p> : null}
          {activity.entityType ? <p className="mt-1 text-xs font-bold text-[#64748b]">Relacionado con {activity.entityType}</p> : null}
        </div>
        {time ? <strong className="shrink-0 text-sm text-[#0f172a]">{localTime(time)}</strong> : null}
      </div>
      {canAct ? <>{actionButtons("mt-4 hidden flex-wrap gap-2 border-t border-[#e5ebf4] pt-3 sm:flex")}<details className="mt-3 sm:hidden"><summary className="cursor-pointer text-sm font-black text-[#2563eb]">… Acciones</summary>{actionButtons("mt-2 flex flex-wrap gap-2")}</details>
        {actionMode ? <div className="mt-3 grid gap-3 rounded-xl border border-[#bfd4fb] bg-[#f8fbff] p-3">
          {actionMode === "complete" || actionMode === "cancel" ? <Textarea aria-label={actionMode === "complete" ? "Nota de cierre" : "Motivo de cancelación"} onChange={(event) => setActionText(event.target.value)} placeholder={actionMode === "complete" ? (activity.requiresCompletionNote ? "Nota de cierre obligatoria" : "Nota de cierre opcional") : "Motivo de cancelación"} value={actionText} /> : null}
          {actionMode === "wait" || actionMode === "reschedule" ? <Input aria-label="Nueva fecha y hora" onChange={(event) => setActionDate(event.target.value)} type="datetime-local" value={actionDate} /> : null}
          {actionMode === "edit" ? <><Input aria-label="Título de actividad" onChange={(event) => setEditTitle(event.target.value)} value={editTitle} /><Textarea aria-label="Descripción de actividad" onChange={(event) => setEditDescription(event.target.value)} value={editDescription} /><Select aria-label="Prioridad" onChange={(event) => setEditPriority(event.target.value as CalendarActivity["priority"])} value={editPriority}><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option></Select><Input aria-label="Fecha y hora" onChange={(event) => setActionDate(event.target.value)} type="datetime-local" value={actionDate} /></> : null}
          <div className="grid grid-cols-2 gap-2 sm:flex"><Button onClick={submitAction} size="sm">Guardar</Button><Button onClick={() => setActionMode(null)} size="sm" variant="secondary">Cerrar</Button></div>
        </div> : null}
        {reassigning && canReassignActivity ? <span className="mt-3 grid w-full min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"><Select aria-label="Nuevo responsable" onChange={(event) => setNextAssignee(event.target.value)} value={nextAssignee}><option value="">Elegir responsable</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</Select><Button disabled={!nextAssignee} onClick={() => { onCommand(activity, { type: "reassign", assigneeProfileId: nextAssignee }); setReassigning(false); }} size="sm">Confirmar</Button></span> : null}</> : null}
    </article>
  );
}

function Agenda({ activities, activityHref, actionsEnabled, assignees, canReassign, currentUserId, focusActivityId, onCommand }: { activities: CalendarActivity[]; activityHref: (id: string) => string; actionsEnabled: boolean; assignees: Array<{ id: string; name: string }>; canReassign: boolean; currentUserId: string; focusActivityId?: string; onCommand: (activity: CalendarActivity, command: CalendarActivityCommand) => void }) {
  const timed = activities.filter((activity) => effectiveTime(activity));
  const withoutTime = activities.filter((activity) => !effectiveTime(activity));
  const groups = new Map<string, CalendarActivity[]>();
  for (const activity of timed) {
    const date = localDate(effectiveTime(activity)!);
    groups.set(date, [...(groups.get(date) ?? []), activity]);
  }
  return (
    <div className="grid gap-5">
      {[...groups.entries()].map(([date, rows]) => <section key={date}><div className="mb-2 flex items-center justify-between"><h2 className="capitalize font-black text-[#334155]">{dayLabel(date)}</h2><Button onClick={() => openQuickCapture(date)} size="sm" variant="secondary">+ Agendar</Button></div><div className="grid gap-2">{rows.map((activity) => <ActivityCard activityHref={activityHref(activity.id)} actionsEnabled={actionsEnabled} activity={activity} assignees={assignees} canReassign={canReassign} currentUserId={currentUserId} focused={focusActivityId === activity.id} key={activity.id} onCommand={onCommand} />)}</div></section>)}
      {withoutTime.length ? <section><h2 className="mb-2 font-black text-[#334155]">Sin horario</h2><div className="grid gap-2">{withoutTime.map((activity) => <ActivityCard activityHref={activityHref(activity.id)} actionsEnabled={actionsEnabled} activity={activity} assignees={assignees} canReassign={canReassign} currentUserId={currentUserId} focused={focusActivityId === activity.id} key={activity.id} onCommand={onCommand} />)}</div></section> : null}
    </div>
  );
}

function CalendarGrid({ activities, activityHref, anchor, mode }: { activities: CalendarActivity[]; activityHref: (id: string) => string; anchor: string; mode: Exclude<CalendarMode, "agenda"> }) {
  const dates = calendarPeriod(mode, anchor).dates;
  return <div className={cn("grid overflow-hidden rounded-xl border border-[#d9e2ef] bg-[#d9e2ef] gap-px", mode === "week" ? "grid-cols-1 sm:grid-cols-7" : "grid-cols-2 sm:grid-cols-7")}>
    {dates.map((date) => { const rows = activities.filter((activity) => effectiveTime(activity) && localDate(effectiveTime(activity)!) === date); return <div className="min-h-28 bg-white p-3 text-left" key={date}><button className="w-full text-left hover:text-[#0b6cff]" onClick={() => openQuickCapture(date)} type="button"><strong className="text-sm">{date.slice(8, 10)}</strong><span className="mt-2 block text-xs font-bold text-[#64748b]">{rows.length ? `${rows.length} actividad${rows.length === 1 ? "" : "es"}` : "+ Agendar"}</span></button>{rows.slice(0, 3).map((row) => <Link className="mt-1 block truncate rounded bg-[#eef4ff] px-1.5 py-1 text-xs font-bold text-[#1d4ed8] hover:bg-[#dbeafe]" href={row.href ?? activityHref(row.id)} key={row.id}>{row.title}</Link>)}</div>; })}
  </div>;
}

export function CalendarWorkspace({
  activities,
  activeAssignee,
  activeSearch,
  anchor,
  assignees,
  canViewTeam,
  crmMode,
  currentUserId,
  focusActivityId,
  mode,
  refreshQuery,
  view,
}: {
  activities: CalendarActivity[];
  activeAssignee?: string;
  activeSearch?: string;
  anchor: string;
  assignees: Array<{ id: string; name: string }>;
  canViewTeam: boolean;
  crmMode: boolean;
  currentUserId: string;
  focusActivityId?: string;
  mode: CalendarMode;
  refreshQuery: string;
  view: CalendarActivityView;
}) {
  const [items, setItems] = useState(activities);
  const [message, setMessage] = useState("");
  const base = crmMode ? "/crm/calendario" : "/calendar";
  const visibleViews = viewLabels.filter(([value]) => value !== "team" || canViewTeam);
  const hrefFor = (changes: Record<string, string | undefined>) => {
    const params = new URLSearchParams(refreshQuery);
    params.delete("limit");
    if ("anchor" in changes || "mode" in changes || "view" in changes) {
      params.delete("from");
      params.delete("to");
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    return `${base}?${params.toString()}`;
  };
  const activityHref = (id: string) => hrefFor({ activity: id });
  const urgentCount = items.filter((item) => item.priority === "urgent").length;
  const overdueCount = items.filter((item) => item.timingState === "overdue").length;
  const refresh = useCallback(async () => {
    const response = await fetch(`/api/calendar/activities?${refreshQuery}`, { cache: "no-store" });
    const body = await response.json() as { data?: CalendarActivity[] };
    if (body.data) setItems(body.data);
  }, [refreshQuery]);
  useEffect(() => {
    const onCalendarRefresh = () => { void refresh(); };
    window.addEventListener("starlim:calendar-refresh", onCalendarRefresh);
    return () => window.removeEventListener("starlim:calendar-refresh", onCalendarRefresh);
  }, [refresh]);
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
    await refresh();
    setMessage("Actividad actualizada.");
  };
  return <div className="grid gap-5">
    <Card className="p-3"><nav aria-label="Vistas de calendario" className="flex gap-2 overflow-x-auto">{visibleViews.map(([value, label]) => <Link className={cn("rounded-lg px-4 py-2 text-sm font-black whitespace-nowrap", view === value ? "bg-[#0b6cff] text-white" : "bg-[#f1f5f9] text-[#475569]")} href={hrefFor({ view: value, mode: value === "upcoming" ? mode : undefined, activity: undefined })} key={value}>{label}</Link>)}</nav></Card>
    <div data-mobile-calendar-metrics className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible"><Card className="min-w-[9.5rem] snap-start p-4 sm:min-w-0"><span className="text-xs font-black uppercase tracking-wide text-[#64748b]">Actividades visibles</span><strong className="mt-1 block text-2xl text-[#0f172a]">{items.length}</strong></Card><Card className="min-w-[9.5rem] snap-start p-4 sm:min-w-0"><span className="text-xs font-black uppercase tracking-wide text-[#64748b]">Urgentes</span><strong className="mt-1 block text-2xl text-[#b42318]">{urgentCount}</strong></Card><Card className="min-w-[9.5rem] snap-start p-4 sm:min-w-0"><span className="text-xs font-black uppercase tracking-wide text-[#64748b]">Vencidas</span><strong className="mt-1 block text-2xl text-[#b54708]">{overdueCount}</strong></Card></div>
    <Card className="p-3"><form action={base} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)_auto_auto]" method="get"><input name="view" type="hidden" value={view} /><input name="mode" type="hidden" value={mode} /><input name="anchor" type="hidden" value={anchor} /><Input defaultValue={activeSearch} name="search" placeholder="Buscar por título o detalle" />{canViewTeam ? <Select defaultValue={activeAssignee} name="assignee"><option value="">Todos los responsables</option>{assignees.map((assignee) => <option key={assignee.id} value={assignee.id}>{assignee.name}</option>)}</Select> : <input name="assignee" type="hidden" value={activeAssignee ?? ""} />}<Button type="submit">Filtrar</Button><Link className="rounded-lg border border-[#d9e2ef] px-4 py-2 text-center text-sm font-black text-[#475569]" href={hrefFor({ search: undefined, assignee: undefined, activity: undefined })}>Limpiar</Link></form></Card>
    {crmMode ? <div className="rounded-xl border border-[#bfd4fb] bg-[#eef4ff] px-4 py-3 text-sm font-bold text-[#1d4ed8]">Vista CRM: podés vincular cada actividad a clientes y prospectos desde + Agendar.</div> : null}
    {view === "upcoming" ? <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex gap-2">{(["agenda", "week", "month"] as CalendarMode[]).map((value) => <Link className={cn("rounded-lg border px-3 py-2 text-sm font-black", mode === value ? "border-[#2563eb] bg-[#eef4ff] text-[#1d4ed8]" : "border-[#d9e2ef] bg-white text-[#64748b]")} href={hrefFor({ view: "upcoming", mode: value })} key={value}>{value === "agenda" ? "Agenda" : value === "week" ? "Semana" : "Mes"}</Link>)}</div>{mode !== "agenda" ? <div className="flex gap-2"><Link className="rounded-lg border border-[#d9e2ef] bg-white px-3 py-2 text-sm font-black text-[#475569]" href={hrefFor({ anchor: shiftCalendarAnchor(mode, anchor, -1) })}>Anterior</Link><Link className="rounded-lg border border-[#d9e2ef] bg-white px-3 py-2 text-sm font-black text-[#475569]" href={hrefFor({ anchor: shiftCalendarAnchor(mode, anchor, 1) })}>Siguiente</Link></div> : null}</div> : null}
    {message ? <p aria-live="polite" className="rounded-lg border border-[#bfd4fb] bg-[#eef4ff] px-4 py-3 text-sm font-bold text-[#1d4ed8]">{message}</p> : null}
    {items.length === 0 ? <Card className="grid place-items-center p-10 text-center"><div><h2 className="text-xl font-black text-[#0f172a]">No hay actividades en esta vista</h2><p className="mt-1 text-sm font-medium text-[#64748b]">Agendá el próximo paso ahora y evitá que quede suelto.</p><Button className="mt-4" onClick={() => openQuickCapture()} type="button">+ Agendar</Button></div></Card> : view === "upcoming" && mode !== "agenda" && !focusActivityId ? <CalendarGrid activities={items} activityHref={activityHref} anchor={anchor} mode={mode} /> : <Agenda activityHref={activityHref} actionsEnabled={view !== "history"} activities={items} assignees={assignees} canReassign={canViewTeam} currentUserId={currentUserId} focusActivityId={focusActivityId} onCommand={runCommand} />}
  </div>;
}
