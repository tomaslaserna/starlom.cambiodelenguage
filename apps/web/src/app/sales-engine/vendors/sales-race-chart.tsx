"use client";

import type { SalesRaceSnapshot } from "@/lib/sales-race-domain";

const WIDTH = 760;
const HEIGHT = 300;
const PAD = { top: 26, right: 24, bottom: 42, left: 70 };

const compact = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 });

export function SalesRaceChart({ snapshot }: { snapshot: SalesRaceSnapshot }) {
  const points = Math.max(1, ...snapshot.participants.map((participant) => participant.series.length));
  const maximum = Math.max(1, snapshot.goal, ...snapshot.participants.flatMap((participant) => participant.series.map((point) => point.amount)));
  const x = (index: number) => PAD.left + (index / Math.max(1, points - 1)) * (WIDTH - PAD.left - PAD.right);
  const y = (amount: number) => PAD.top + (1 - amount / maximum) * (HEIGHT - PAD.top - PAD.bottom);
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6" aria-label="Evolución acumulada por vendedor">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-xs font-black uppercase tracking-[0.18em] text-blue-600">Ritmo del mes</p><h2 className="text-xl font-black text-slate-950">Evolución acumulada por vendedor</h2></div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs font-bold text-slate-600">
          {snapshot.participants.map((participant) => <span className="flex items-center gap-2" key={participant.id}><i className="h-2.5 w-2.5 rounded-full" style={{ background: participant.color }} />{participant.name}</span>)}
        </div>
      </div>
      <div className="overflow-x-auto">
        <svg aria-label="Gráfica de líneas acumuladas de ventas por vendedor" className="h-auto min-w-[680px] w-full" role="img" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
          {ticks.map((tick) => {
            const tickY = y(maximum * tick);
            return <g key={tick}><line x1={PAD.left} x2={WIDTH - PAD.right} y1={tickY} y2={tickY} stroke="#e2e8f0" strokeDasharray="4 6" /><text fill="#64748b" fontSize="11" textAnchor="end" x={PAD.left - 10} y={tickY + 4}>{compact.format(maximum * tick)}</text></g>;
          })}
          <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(snapshot.goal)} y2={y(snapshot.goal)} stroke="#0f172a" strokeDasharray="7 5" strokeWidth="1.5" />
          <text fill="#0f172a" fontSize="11" fontWeight="700" textAnchor="end" x={WIDTH - PAD.right} y={Math.max(14, y(snapshot.goal) - 7)}>Meta</text>
          {snapshot.participants.map((participant) => {
            const path = participant.series.map((point, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(point.amount)}`).join(" ");
            const last = participant.series.at(-1);
            return <g key={participant.id}>{path ? <path d={path} fill="none" stroke={participant.color} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" /> : null}{last ? <circle cx={x(participant.series.length - 1)} cy={y(last.amount)} fill={participant.color} r="5" stroke="white" strokeWidth="2" /> : null}</g>;
          })}
          <text fill="#64748b" fontSize="11" x={PAD.left} y={HEIGHT - 12}>Inicio del mes</text>
          <text fill="#64748b" fontSize="11" textAnchor="end" x={WIDTH - PAD.right} y={HEIGHT - 12}>Hoy</text>
        </svg>
      </div>
    </section>
  );
}
