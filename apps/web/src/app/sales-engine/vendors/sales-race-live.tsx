"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useVisibilityAwarePolling } from "@/components/use-visibility-aware-polling";
import { formatCurrency, formatDateTime } from "@/lib/format";
import type { SalesRaceSnapshot } from "@/lib/sales-race-domain";
import { SalesRaceChart } from "./sales-race-chart";
import styles from "./sales-race-live.module.css";

type Props = { initialSnapshot: SalesRaceSnapshot; canEditGoal: boolean };

export function SalesRaceLive({ initialSnapshot, canEditGoal }: Props) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [status, setStatus] = useState<"live" | "refreshing" | "demorado">("live");
  const [goalDraft, setGoalDraft] = useState(String(initialSnapshot.goal));
  const [message, setMessage] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setStatus("refreshing");
    try {
      const response = await fetch(`/api/sales-engine/race?period=${snapshot.period.slice(0, 7)}`, { cache: "no-store" });
      const payload = await response.json() as { ok?: boolean; snapshot?: SalesRaceSnapshot };
      if (!response.ok || !payload.snapshot) throw new Error("No se pudo actualizar");
      setSnapshot(payload.snapshot);
      setGoalDraft(String(payload.snapshot.goal));
      setStatus("live");
    } catch {
      setStatus("demorado");
    }
  }, [snapshot.period]);

  useVisibilityAwarePolling(refresh, { intervalMs: 15_000, runImmediately: false, refreshOnFocus: true, refreshOnVisible: true });

  const remaining = Math.max(0, snapshot.goal - snapshot.teamTotal);
  const periodDate = new Date(`${snapshot.period}T12:00:00-03:00`);
  const generatedDate = new Date(snapshot.generatedAt);
  const monthEnd = new Date(periodDate.getFullYear(), periodDate.getMonth() + 1, 0, 23, 59, 59);
  const daysRemaining = generatedDate > monthEnd ? 0 : Math.max(0, Math.ceil((monthEnd.getTime() - generatedDate.getTime()) / 86_400_000));
  const requiredDaily = daysRemaining > 0 ? remaining / daysRemaining : remaining;
  const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(periodDate);

  const saveGoal = async (event: FormEvent) => {
    event.preventDefault();
    const nextGoal = Number(goalDraft);
    if (!Number.isFinite(nextGoal) || nextGoal < 0) return setMessage("Ingresá una meta válida.");
    const previous = snapshot;
    setSnapshot({ ...snapshot, goal: nextGoal, progressPercent: nextGoal > 0 ? snapshot.teamTotal / nextGoal * 100 : 0 });
    setMessage("Guardando meta...");
    try {
      const response = await fetch("/api/sales-engine/race", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ goal: nextGoal, period: snapshot.period.slice(0, 7) }) });
      const payload = await response.json() as { snapshot?: SalesRaceSnapshot; error?: string };
      if (!response.ok || !payload.snapshot) throw new Error(payload.error ?? "No se pudo guardar");
      setSnapshot(payload.snapshot);
      setMessage("Meta actualizada.");
    } catch (error) {
      setSnapshot(previous);
      setGoalDraft(String(previous.goal));
      setMessage(error instanceof Error ? error.message : "No se pudo guardar la meta.");
    }
  };

  const fullscreen = async () => {
    if (!document.fullscreenElement) await stageRef.current?.requestFullscreen();
    else await document.exitFullscreen();
  };

  return (
    <div className={`${styles.stage} grid gap-5`} ref={stageRef}>
      <section className="overflow-hidden rounded-3xl bg-[radial-gradient(circle_at_top_right,#2563eb_0%,#0f3d91_42%,#071c45_100%)] p-6 text-white shadow-xl sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div><p className="text-xs font-black uppercase tracking-[0.2em] text-blue-200">Carrera de ventas en vivo</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">Starlim avanza en equipo</h1><p className="mt-2 max-w-2xl text-sm text-blue-100">Ventas entregadas del mes, importe final con IVA incluido.</p></div>
          <div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-xs font-bold"><i className={`${styles.liveDot} h-2.5 w-2.5 rounded-full bg-emerald-400`} />{status === "live" ? "En vivo" : status === "refreshing" ? "Actualizando" : "Datos demorados"}</span><button className="rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/20" onClick={fullscreen} type="button">Pantalla completa</button></div>
        </div>
        <div className="mt-7 grid gap-5 lg:grid-cols-[1fr_auto] lg:items-end">
          <div><div className="flex items-end justify-between gap-3"><div><span className="text-xs font-bold uppercase tracking-wider text-blue-200">Avance total</span><strong className="mt-1 block text-4xl font-black">{formatCurrency(snapshot.teamTotal)}</strong></div><strong className="text-2xl font-black">{snapshot.progressPercent.toFixed(1)}%</strong></div><div className="mt-4 h-4 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-cyan-300 to-emerald-400 transition-[width] duration-700" style={{ width: `${Math.min(100, Math.max(0, snapshot.progressPercent))}%` }} /></div></div>
          <div className="min-w-[245px] rounded-2xl bg-white/10 p-4"><span className="text-xs font-bold uppercase tracking-wider text-blue-200">Meta mensual</span><strong className="mt-1 block text-2xl font-black">{formatCurrency(snapshot.goal)}</strong>{canEditGoal ? <form className="mt-3 flex gap-2" onSubmit={saveGoal}><input aria-label="Nueva meta mensual" className="min-w-0 flex-1 rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-sm text-white outline-none placeholder:text-blue-200" onChange={(event) => setGoalDraft(event.target.value)} type="number" value={goalDraft} /><button className="rounded-lg bg-white px-3 py-2 text-sm font-black text-blue-800" type="submit">Guardar</button></form> : null}{message ? <p className="mt-2 text-xs text-blue-100">{message}</p> : null}</div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className="text-xs font-bold uppercase tracking-wider text-slate-500">Mes en curso</span><strong className="mt-2 block capitalize text-xl font-black text-slate-950">{monthLabel}</strong></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className="text-xs font-bold uppercase tracking-wider text-slate-500">Falta para la meta</span><strong className="mt-2 block text-xl font-black text-slate-950">{formatCurrency(remaining)}</strong></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className="text-xs font-bold uppercase tracking-wider text-slate-500">Días restantes</span><strong className="mt-2 block text-xl font-black text-slate-950">{daysRemaining}</strong></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className="text-xs font-bold uppercase tracking-wider text-slate-500">Ritmo diario requerido</span><strong className="mt-2 block text-xl font-black text-slate-950">{formatCurrency(requiredDaily)}</strong></div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(310px,.8fr)]">
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><div className="mb-5"><p className="text-xs font-black uppercase tracking-[0.18em] text-blue-600">Pista mensual</p><h2 className="text-xl font-black text-slate-950">Aporte a la meta de la marca</h2></div><div className="grid gap-5">{snapshot.participants.map((participant) => <article key={participant.id}><div className="mb-2 flex flex-wrap items-end justify-between gap-2"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full text-sm font-black text-white" style={{ background: participant.color }}>{participant.position}</span><div><strong className="block text-sm font-black text-slate-900">{participant.name}</strong><span className="text-xs text-slate-500">{participant.salesCount} ventas · última {formatDateTime(participant.lastSaleAt)}</span></div></div><strong className="text-lg font-black text-slate-950">{formatCurrency(participant.amount)}</strong></div><div className="h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full transition-[width] duration-700" style={{ background: participant.color, width: `${Math.min(100, Math.max(0, participant.progressPercent))}%` }} /></div></article>)}</div></section>
        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"><p className="text-xs font-black uppercase tracking-[0.18em] text-blue-600">Ranking en vivo</p><div className="mt-4 grid gap-3">{snapshot.participants.map((participant) => <div className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3" key={participant.id}><span className="text-xl font-black text-slate-400">#{participant.position}</span><i className="h-3 w-3 rounded-full" style={{ background: participant.color }} /><div className="min-w-0 flex-1"><strong className="block truncate text-sm text-slate-900">{participant.name}</strong><span className="text-xs text-slate-500">{participant.salesCount} ventas</span></div><strong className="text-sm text-slate-950">{formatCurrency(participant.amount)}</strong></div>)}</div><div className="mt-5 border-t border-slate-200 pt-4"><div className="flex justify-between text-sm"><span className="font-bold text-slate-600">Sin asignar · {snapshot.unassignedSalesCount} ventas sin asignar</span><strong>{formatCurrency(snapshot.unassignedTotal)}</strong></div><div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600"><strong className="block text-slate-900">Conciliación {snapshot.reconciliationDifference === 0 ? "correcta" : "a revisar"}</strong>Aportes de vendedores {formatCurrency(snapshot.assignedTotal)} + Sin asignar {formatCurrency(snapshot.unassignedTotal)} = Total Starlim {formatCurrency(snapshot.teamTotal)}</div></div></section>
      </div>
      <SalesRaceChart snapshot={snapshot} />
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-500"><span>Actualizado {formatDateTime(snapshot.generatedAt)}</span>{status === "demorado" ? <button className="font-black text-blue-700" onClick={() => void refresh()} type="button">Reintentar actualización</button> : null}</div>
    </div>
  );
}
