import { Card, CardContent } from "@/components/ui";
import type { VendorProfileDashboard } from "@/lib/vendor-profile";

type Props = Pick<VendorProfileDashboard, "score" | "scoreHistory" | "scoreDrivers">;
const labels = { acquisition: "Captación", reactivation: "Reactivación", development: "Desarrollo de cartera", collections: "Cobranza" } as const;

export function VendorScoreCard({ score, scoreHistory, scoreDrivers }: Props) {
  const status = score.status === "consolidated" ? "Consolidado" : score.status === "provisional" ? "Provisional" : "Datos insuficientes";
  return <Card className="overflow-hidden border-slate-200">
    <CardContent className="grid gap-6 p-5 lg:grid-cols-[0.8fr_1.2fr]">
      <section>
        <div className="flex items-start justify-between gap-3">
          <div><span className="text-xs font-bold uppercase tracking-[.16em] text-slate-500">Score comercial</span><strong className="mt-1 block text-5xl font-black text-slate-950">{score.value == null ? "—" : Math.round(score.value)}</strong></div>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${score.status === "consolidated" ? "bg-emerald-100 text-emerald-800" : score.status === "provisional" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{status}</span>
        </div>
        <p className="mt-2 text-sm text-slate-600">Mide captación, reactivación, crecimiento de cartera y calidad de cobranza. No modifica las comisiones.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {(Object.keys(labels) as Array<keyof typeof labels>).map((key) => {
            const value = score.components[key];
            return <div className="rounded-xl bg-slate-50 p-3" key={key}><div className="flex justify-between text-sm"><span className="font-semibold text-slate-700">{labels[key]}</span><strong>{value == null ? "—" : Math.round(value)}</strong></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-blue-600" style={{ width: `${value ?? 0}%` }} /></div>{key === "development" && score.estimatedDevelopment ? <small className="mt-1 block text-amber-700">Estimado por baja comparabilidad de precios</small> : null}</div>;
          })}
        </div>
      </section>
      <section className="grid gap-5 sm:grid-cols-2">
        <div><h3 className="font-black text-slate-900">Evolución</h3><div className="mt-3 flex h-32 items-end gap-2">{scoreHistory.length ? scoreHistory.map((point) => <div className="flex min-w-0 flex-1 flex-col items-center gap-1" key={point.periodEnd}><div className="w-full rounded-t bg-blue-500" style={{ height: `${Math.max(4, point.score ?? 4)}%` }} /><small className="max-w-full truncate text-[10px] text-slate-500">{point.periodEnd.slice(5)}</small></div>) : <p className="text-sm text-slate-500">La evolución oficial comienza en diciembre de 2026.</p>}</div></div>
        <div><h3 className="font-black text-slate-900">Factores recientes</h3><div className="mt-3 grid gap-2">{scoreDrivers.length ? scoreDrivers.map((driver, index) => <div className="rounded-lg border border-slate-200 p-2 text-sm" key={`${driver.clientName}-${driver.occurredAt}-${index}`}><strong className="block text-slate-800">{driver.clientName}</strong><span className="text-slate-500">{driver.eventType.includes("reactivation") ? `Reactivación${driver.inactivityDays == null ? "" : ` · ${driver.inactivityDays} días`}` : "Alta o cambio de cartera"} · +{driver.units} u.</span></div>) : <p className="text-sm text-slate-500">Todavía no hay eventos comerciales auditados en esta ventana.</p>}</div></div>
      </section>
    </CardContent>
  </Card>;
}
