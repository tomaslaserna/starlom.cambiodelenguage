"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, Card, Input, StatusBadge, cn } from "@/components/ui";
import type { CalendarActivity, CalendarActivityView } from "@/lib/calendar-activities";

const views: Array<[CalendarActivityView, string]> = [
  ["today", "Hoy"],
  ["upcoming", "Próximos"],
  ["team", "Equipo"],
  ["overdue", "Vencidos"],
  ["history", "Historial"],
];

const timeFormatter = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Cordoba",
  hour: "2-digit",
  minute: "2-digit",
});

const dateFormatter = new Intl.DateTimeFormat("es-AR", {
  timeZone: "America/Argentina/Cordoba",
  day: "2-digit",
  month: "short",
});

function effectiveTime(activity: CalendarActivity) {
  return activity.dueAt || activity.remindAt || activity.startsAt;
}

function activityHref(activity: CalendarActivity) {
  return activity.href ?? `/?calendarView=upcoming&activity=${activity.id}`;
}

function badge(activity: CalendarActivity) {
  if (activity.workflowStatus === "completed") return { label: "Completada", tone: "success" as const };
  if (activity.workflowStatus === "cancelled") return { label: "Cancelada", tone: "neutral" as const };
  if (activity.timingState === "overdue") return { label: "Vencida", tone: "danger" as const };
  if (activity.priority === "urgent") return { label: "Urgente", tone: "warning" as const };
  if (activity.kind === "system") return { label: "Sistema", tone: "info" as const };
  return { label: "Pendiente", tone: "accent" as const };
}

export function HomeCalendarRail({
  activities,
  canViewTeam,
  month,
  view,
}: {
  activities: CalendarActivity[];
  canViewTeam: boolean;
  month: string;
  view: CalendarActivityView;
}) {
  const [items, setItems] = useState(activities);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [noteId, setNoteId] = useState<string | null>(null);
  const [completionNote, setCompletionNote] = useState("");

  useEffect(() => {
    setItems(activities);
    setMessage("");
    setNoteId(null);
    setCompletionNote("");
  }, [activities, view]);

  async function complete(activity: CalendarActivity, note?: string) {
    if (activity.requiresCompletionNote && !note?.trim()) {
      setNoteId(activity.id);
      setMessage("Agregá la nota de cierre para completar la tarea.");
      return;
    }
    setBusyId(activity.id);
    setMessage("");
    const response = await fetch(`/api/calendar/activities/${activity.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedVersion: activity.version, command: { type: "complete", note: note?.trim() || undefined } }),
    });
    const body = await response.json() as { data?: CalendarActivity; error?: string };
    setBusyId(null);
    if (!response.ok || !body.data) {
      setMessage(body.error || "No pudimos completar la actividad.");
      return;
    }
    setItems((current) => view === "history"
      ? current.map((item) => item.id === activity.id ? body.data! : item)
      : current.filter((item) => item.id !== activity.id));
    setNoteId(null);
    setCompletionNote("");
    setMessage("Actividad completada.");
    window.dispatchEvent(new CustomEvent("starlim:calendar-refresh"));
  }

  return (
    <Card className="min-w-0 overflow-hidden p-0" data-home-calendar-rail>
      <div className="border-b border-[#e5ebf4] px-4 py-4 sm:px-5">
        <p className="erp-text-caption font-bold uppercase tracking-wide text-[#64748b]">Bandeja de trabajo</p>
        <h2 className="mt-1 text-xl font-black text-[#0f172a]">Qué requiere tu atención</h2>
        <nav aria-label="Vistas de agenda" className="mt-4 flex gap-1 overflow-x-auto pb-1 xl:grid xl:grid-cols-3">
          {views.filter(([key]) => key !== "team" || canViewTeam).map(([key, label]) => (
            <Link
              className={cn(
                "whitespace-nowrap rounded-lg px-3 py-2 text-center text-xs font-black transition-colors",
                view === key ? "bg-[#1769e8] text-white" : "bg-[#f1f5f9] text-[#526177] hover:bg-[#e7eef8]",
              )}
              href={`/?month=${month}&calendarView=${key}`}
              key={key}
            >{label}</Link>
          ))}
        </nav>
      </div>

      {message ? <p aria-live="polite" className="m-4 rounded-lg border border-[#bfd4fb] bg-[#eef4ff] px-3 py-2 text-sm font-bold text-[#1d4ed8]">{message}</p> : null}

      <div className="max-h-[34rem] overflow-y-auto overscroll-contain p-3">
        {items.length === 0 ? (
          <div className="grid min-h-60 place-items-center px-4 text-center">
            <div>
              <span className="mx-auto grid size-11 place-items-center rounded-full bg-[#edf9f1] text-xl font-black text-[#08783b]">✓</span>
              <h3 className="mt-3 font-black text-[#0f172a]">Todo limpio</h3>
              <p className="mt-1 text-sm font-medium text-[#64748b]">No hay actividades pendientes en esta vista.</p>
            </div>
          </div>
        ) : (
          <div className="grid gap-2">
            {items.map((activity) => {
              const state = badge(activity);
              const time = effectiveTime(activity);
              const canComplete = activity.kind !== "system" && !["completed", "cancelled"].includes(activity.workflowStatus);
              return (
                <article className="rounded-xl border border-[#dde5ef] bg-white p-3 shadow-[0_4px_14px_rgba(15,23,42,.03)]" key={activity.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <StatusBadge className="min-h-5 px-2 text-[10px]" tone={state.tone}>{state.label}</StatusBadge>
                      <Link className="mt-1.5 block break-words text-sm font-black leading-snug text-[#13213a] hover:text-[#1769e8]" href={activityHref(activity)}>
                        {activity.title}
                      </Link>
                    </div>
                    {time ? <time className="shrink-0 text-right text-xs font-black text-[#526177]" dateTime={time}>{dateFormatter.format(new Date(time))}<br />{timeFormatter.format(new Date(time))}</time> : null}
                  </div>
                  {activity.description ? <p className="mt-1 line-clamp-1 text-xs font-medium leading-relaxed text-[#64748b]">{activity.description}</p> : null}
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#edf1f6] pt-2">
                    <span className="truncate text-xs font-bold text-[#7b8799]">{activity.assigneeName || activity.ownerName || "Sin responsable"}</span>
                    {canComplete ? <Button data-calendar-command="complete" disabled={busyId === activity.id} onClick={() => void complete(activity)} size="sm" variant="secondary">Completar</Button> : <Link className="text-xs font-black text-[#1769e8] hover:underline" href={activityHref(activity)}>Ver detalle</Link>}
                  </div>
                  {noteId === activity.id ? (
                    <div className="mt-2 grid gap-2 rounded-lg bg-[#f8fbff] p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                      <Input aria-label="Nota de cierre" autoFocus onChange={(event) => setCompletionNote(event.target.value)} placeholder="Qué se resolvió" value={completionNote} />
                      <Button disabled={!completionNote.trim() || busyId === activity.id} onClick={() => void complete(activity, completionNote)} size="sm">Guardar</Button>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
