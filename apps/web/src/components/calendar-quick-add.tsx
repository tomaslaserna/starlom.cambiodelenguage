"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { resolveCalendarRecurrence } from "@/lib/calendar-quick-capture";

type Candidate = { id: string; name: string; username?: string; type?: string };
type Proposal = {
  originalText: string;
  title: string;
  startsAt: string | null;
  assigneeCandidates: Candidate[];
  entityCandidates: Candidate[];
  availableAssignees: Candidate[];
  availableEntities: Candidate[];
  recurrence: { type: "none" | "daily" | "weekly" | "monthly"; dayOfWeek?: number; dayOfMonth?: number; time?: string };
  issues: string[];
  confidence: "high" | "needs_confirmation";
};
type UiState = "capture" | "proposal" | "saving" | "success" | "error";

function localInputValue(iso: string | null) {
  if (!iso) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Cordoba",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function issueMessage(issue: string) {
  return ({
    schedule_missing: "Elegí la fecha y hora.",
    schedule_invalid: "La fecha u hora escrita no es válida.",
    assignee_ambiguous: "Elegí a cuál responsable te referías.",
    assignee_not_found: "No encontramos ese responsable activo.",
    entity_ambiguous: "Elegí con qué cliente o prospecto relacionarlo.",
    empty_input: "Escribí qué querés agendar.",
    title_missing: "Completá el título.",
  } as Record<string, string>)[issue] ?? "Revisá este dato antes de guardar.";
}

export function CalendarQuickAdd() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<UiState>("capture");
  const [capture, setCapture] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [entityKey, setEntityKey] = useState("");
  const [entitySearch, setEntitySearch] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState("normal");
  const [recurrence, setRecurrence] = useState("none");
  const [remindMinutes, setRemindMinutes] = useState("15");
  const [requiresCompletionNote, setRequiresCompletionNote] = useState(false);
  const [message, setMessage] = useState("");

  const reset = useCallback(() => {
    setState("capture");
    setCapture("");
    setProposal(null);
    setTitle("");
    setStartsAt("");
    setAssigneeId("");
    setEntityKey("");
    setEntitySearch("");
    setDescription("");
    setPriority("normal");
    setRecurrence("none");
    setRemindMinutes("15");
    setRequiresCompletionNote(false);
    setMessage("");
  }, []);

  const openDrawer = useCallback((prefillDate?: string) => {
    reset();
    setOpen(true);
    if (prefillDate && /^\d{4}-\d{2}-\d{2}$/.test(prefillDate)) {
      const start = `${prefillDate}T09:00`;
      setProposal({ originalText: "", title: "", startsAt: `${start}:00-03:00`, assigneeCandidates: [], entityCandidates: [], availableAssignees: [], availableEntities: [], recurrence: { type: "none" }, issues: ["title_missing"], confidence: "needs_confirmation" });
      setTitle("");
      setStartsAt(start);
      setState("proposal");
      void fetch("/api/calendar/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Agendar" }),
      }).then((response) => response.json()).then((body: { data?: Proposal }) => {
        if (body.data) setProposal((current) => current ? {
          ...current,
          availableAssignees: body.data!.availableAssignees,
          availableEntities: body.data!.availableEntities,
        } : current);
      }).catch(() => undefined);
    }
  }, [reset]);

  const closeDrawer = useCallback(() => {
    setOpen(false);
    reset();
  }, [reset]);

  useEffect(() => {
    const openFromShell = (event: Event) => openDrawer((event as CustomEvent<{ date?: string }>).detail?.date);
    const keyboard = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        openDrawer();
      }
      if (event.key === "Escape") closeDrawer();
    };
    window.addEventListener("starlim:calendar-open", openFromShell);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("starlim:calendar-open", openFromShell);
      window.removeEventListener("keydown", keyboard);
    };
  }, [closeDrawer, openDrawer]);

  useEffect(() => {
    if (open && state === "capture") window.setTimeout(() => document.getElementById("calendar-capture")?.focus(), 0);
  }, [open, state]);

  async function propose(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      const response = await fetch("/api/calendar/capture", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: capture }),
      });
      const body = await response.json() as { ok?: boolean; data?: Proposal; error?: string };
      if (!response.ok || !body.data) throw new Error(body.error || "No pudimos interpretar el recordatorio");
      const next = body.data;
      setProposal(next);
      setTitle(next.title);
      setStartsAt(localInputValue(next.startsAt));
      setAssigneeId(next.assigneeCandidates.length === 1 ? next.assigneeCandidates[0].id : "");
      setEntityKey(next.entityCandidates.length === 1 ? `${next.entityCandidates[0].type}:${next.entityCandidates[0].id}` : "");
      setRecurrence(next.recurrence.type);
      setState("proposal");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "No pudimos interpretar el recordatorio");
    }
  }

  const blocking = useMemo(() => {
    if (!title.trim() || !startsAt) return true;
    if (proposal?.issues.some((issue) => ["assignee_ambiguous", "assignee_not_found"].includes(issue)) && !assigneeId) return true;
    if (proposal?.issues.includes("entity_ambiguous") && !entityKey) return true;
    return false;
  }, [assigneeId, entityKey, proposal, startsAt, title]);

  const visibleIssues = useMemo(() => (proposal?.issues ?? []).filter((issue) => {
    if (issue === "schedule_missing" && startsAt) return false;
    if (issue === "schedule_invalid" && startsAt) return false;
    if (issue === "title_missing" && title.trim()) return false;
    if (["assignee_ambiguous", "assignee_not_found"].includes(issue) && assigneeId) return false;
    if (issue === "entity_ambiguous" && entityKey) return false;
    return true;
  }), [assigneeId, entityKey, proposal, startsAt, title]);

  const visibleEntities = useMemo(() => {
    if (!proposal) return [];
    const query = entitySearch.trim().toLocaleLowerCase("es");
    if (!query) return proposal.entityCandidates;
    return proposal.availableEntities.filter((candidate) => candidate.name.toLocaleLowerCase("es").includes(query)).slice(0, 50);
  }, [entitySearch, proposal]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (blocking) return;
    setState("saving");
    setMessage("");
    const [entityType, entityId] = entityKey ? entityKey.split(":", 2) : [null, null];
    const starts = new Date(`${startsAt}:00-03:00`);
    const notice = Math.max(0, Number(remindMinutes) || 0);
    try {
      const response = await fetch("/api/calendar/activities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: assigneeId ? "delegated" : "reminder",
          title: title.trim(),
          description: description.trim(),
          assigneeProfileId: assigneeId || null,
          priority,
          startsAt: starts.toISOString(),
          dueAt: starts.toISOString(),
          remindAt: new Date(starts.getTime() - notice * 60_000).toISOString(),
          recurrence: resolveCalendarRecurrence(
            recurrence as "none" | "daily" | "weekly" | "monthly",
            proposal?.recurrence,
            starts.toISOString(),
          ),
          entityType,
          entityId,
          requiresCompletionNote,
        }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || "No pudimos guardar la actividad");
      window.dispatchEvent(new CustomEvent("starlim:calendar-refresh"));
      setState("success");
      setMessage("Actividad agendada correctamente.");
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "No pudimos guardar la actividad");
    }
  }

  return (
    <>
      <Button className="hidden lg:inline-flex" onClick={() => openDrawer()} size="sm" title="Ctrl/Cmd + Shift + A" type="button">+ Agendar</Button>
      {open ? createPortal((
        <div aria-labelledby="calendar-quick-title" aria-modal="true" className="fixed inset-0 z-[100] flex justify-end" role="dialog">
          <button aria-label="Cerrar agenda rápida" className="absolute inset-0 bg-[#07182d]/45" onClick={closeDrawer} type="button" />
          <section className="relative z-10 flex h-full w-full max-w-[520px] flex-col overflow-y-auto bg-white p-5 shadow-[-24px_0_70px_rgba(15,23,42,.22)] sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div><span className="text-xs font-black uppercase tracking-[.12em] text-[#2563eb]">Agenda operativa</span><h2 className="mt-1 text-2xl font-black text-[#0f172a]" id="calendar-quick-title">¿Qué querés recordar?</h2></div>
              <Button aria-label="Cerrar" onClick={closeDrawer} size="sm" type="button" variant="secondary">×</Button>
            </div>

            {state === "capture" || (state === "error" && !proposal) ? (
              <form className="mt-6 grid gap-4" onSubmit={propose}>
                <Field htmlFor="calendar-capture" label="Escribilo como lo dirías">
                  <Input autoFocus id="calendar-capture" maxLength={500} onChange={(event) => setCapture(event.target.value)} placeholder="Ej: cobrar a Italy mañana 10 hs" value={capture} />
                </Field>
                <p className="text-sm font-medium text-[#64748b]">Podés incluir fecha, hora, responsable y recurrencia. Antes de guardar te mostramos cómo lo entendimos.</p>
                <Button disabled={!capture.trim()} type="submit">Continuar</Button>
              </form>
            ) : null}

            {proposal && (state === "proposal" || state === "saving" || state === "error") ? (
              <form className="mt-6 grid gap-4" onSubmit={save}>
                <Field htmlFor="calendar-proposal-title" label="Título" required><Input id="calendar-proposal-title" onChange={(event) => setTitle(event.target.value)} value={title} /></Field>
                <Field htmlFor="calendar-proposal-start" label="Fecha y hora" required><Input id="calendar-proposal-start" onChange={(event) => setStartsAt(event.target.value)} type="datetime-local" value={startsAt} /></Field>
                <Field htmlFor="calendar-proposal-assignee" label="Responsable">
                  <Select id="calendar-proposal-assignee" onChange={(event) => setAssigneeId(event.target.value)} value={assigneeId}>
                    <option value="">Yo mismo</option>
                    {proposal.availableAssignees.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                  </Select>
                </Field>
                <Field htmlFor="calendar-proposal-entity" label="Relacionar con">
                  <Input aria-label="Buscar cliente o prospecto" onChange={(event) => setEntitySearch(event.target.value)} placeholder="Buscar cliente o prospecto" value={entitySearch} />
                  <Select id="calendar-proposal-entity" onChange={(event) => setEntityKey(event.target.value)} value={entityKey}>
                    <option value="">Sin relación</option>
                    {visibleEntities.map((candidate) => <option key={`${candidate.type}:${candidate.id}`} value={`${candidate.type}:${candidate.id}`}>{candidate.name} · {candidate.type === "customer" ? "Cliente" : "Prospecto"}</option>)}
                  </Select>
                </Field>
                {visibleIssues.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">{visibleIssues.map((issue) => <p key={issue}>• {issueMessage(issue)}</p>)}</div> : null}
                <details className="rounded-xl border border-[#d9e2ef] p-4">
                  <summary className="cursor-pointer font-black text-[#0f172a]">Más opciones</summary>
                  <div className="mt-4 grid gap-3">
                    <Field htmlFor="calendar-proposal-description" label="Descripción"><Textarea id="calendar-proposal-description" onChange={(event) => setDescription(event.target.value)} value={description} /></Field>
                    <Field htmlFor="calendar-proposal-priority" label="Prioridad"><Select id="calendar-proposal-priority" onChange={(event) => setPriority(event.target.value)} value={priority}><option value="normal">Normal</option><option value="high">Alta</option><option value="urgent">Urgente</option></Select></Field>
                    <Field htmlFor="calendar-proposal-recurrence" label="Recurrencia"><Select id="calendar-proposal-recurrence" onChange={(event) => setRecurrence(event.target.value)} value={recurrence}><option value="none">Sin recurrencia</option><option value="daily">Diaria</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option></Select></Field>
                    <Field htmlFor="calendar-proposal-notice" label="Avisar antes"><Select id="calendar-proposal-notice" onChange={(event) => setRemindMinutes(event.target.value)} value={remindMinutes}><option value="0">A la hora indicada</option><option value="15">15 minutos</option><option value="60">1 hora</option><option value="1440">1 día</option></Select></Field>
                    <label className="flex items-center gap-2 text-sm font-bold"><input checked={requiresCompletionNote} onChange={(event) => setRequiresCompletionNote(event.target.checked)} type="checkbox" /> Pedir Nota de cierre</label>
                  </div>
                </details>
                <div className="flex gap-2"><Button onClick={() => setState("capture")} type="button" variant="secondary">Volver</Button><Button disabled={blocking || state === "saving"} type="submit">{state === "saving" ? "Guardando…" : "Guardar"}</Button></div>
              </form>
            ) : null}

            {state === "success" ? <div className="mt-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-5"><h3 className="text-lg font-black text-emerald-900">Listo, quedó agendado</h3><p className="mt-1 text-sm font-medium text-emerald-800">Podés verlo y administrarlo desde Calendario.</p><Button className="mt-4" onClick={closeDrawer} type="button">Cerrar</Button></div> : null}
            <p aria-live="polite" className="mt-4 min-h-5 text-sm font-bold text-[#475569]">{message}</p>
          </section>
        </div>
      ), document.body) : null}
    </>
  );
}
