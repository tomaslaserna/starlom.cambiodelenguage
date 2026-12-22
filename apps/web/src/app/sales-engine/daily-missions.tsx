"use client";

import { useState } from "react";
import Link from "next/link";
import { AppIcon, Button, ButtonLink, Card, cn } from "@/components/ui";
import type { AppIconName } from "@/components/ui/app-icon";
import { formatCurrency } from "@/lib/format";
import { missionsForInbox, missionsForLane, splitDailyMissionQueue } from "@/lib/crm-missions";
import type { CrmMission, CrmMissionKind, CrmMissionLane, CrmMissionUrgency, SalesInboxKey } from "@/lib/crm-missions";
import type { SharedProspectBase } from "@/lib/prospect-base";
import { completeSalesMissionAction, dismissCustomerRecontactAction, dismissQuoteRecontactAction } from "./actions";
import { ProspectBasePanel } from "./prospect-base";

const KIND_META: Record<CrmMissionKind, { label: string; icon: AppIconName; explanation: string }> = {
  lead: { label: "Prospectos", icon: "trend", explanation: "Contactos cuya fecha de seguimiento llegó y todavía no fueron atendidos." },
  cliente: { label: "Recontacto de clientes", icon: "user", explanation: "Clientes que se alejaron de su ritmo real de compra." },
  presupuesto: { label: "Presupuestos", icon: "quote", explanation: "Propuestas nuevas a prospectos, próximas a vencer o vencidas que todavía esperan una decisión." },
  lista: { label: "Listas enviadas", icon: "download", explanation: "Listas compartidas cuyo plazo de seguimiento llegó hoy." },
};

const URGENCY_META: Record<CrmMissionUrgency, { label: string; classes: string }> = {
  ahora: { label: "Prioridad alta", classes: "bg-[#fff0ef] text-[#b42318]" },
  hoy: { label: "Para hoy", classes: "bg-[#fff7e5] text-[#9a6700]" },
  proximo: { label: "Próximo paso", classes: "bg-[#edf5ff] text-[#075ac7]" },
};

type SalesEngineLane = CrmMissionLane | "prospectos";

const LANE_META: Array<{ lane: SalesEngineLane; label: string; explanation: string; icon: AppIconName }> = [
  { lane: "presupuestos", label: "Presupuestos", explanation: "Propuestas vigentes o vencidas que esperan una definición.", icon: "quote" },
  { lane: "seguimientos", label: "Seguimientos", explanation: "Prospectos activos y listas enviadas que requieren contacto.", icon: "clock" },
  { lane: "prospectos", label: "Base prospectos", explanation: "Contactos compartidos sin compra o con más de 90 días.", icon: "user" },
  { lane: "recompra", label: "Recompra", explanation: "Clientes en fecha de reposición o con demora inicial.", icon: "clock" },
  { lane: "reactivacion", label: "Reactivación", explanation: "Clientes perdidos que se alejaron de su ritmo habitual.", icon: "trend" },
];

const INBOX_META: Array<{ key: SalesInboxKey; label: string; explanation: string; icon: AppIconName }> = [
  { key: "urgent", label: "Prioridad inmediata", explanation: "Leads, presupuestos o clientes que requieren resolución inmediata.", icon: "warning" },
  { key: "recontacts", label: "Recontactos sugeridos", explanation: "Prospectos, listas enviadas y clientes fuera de su ritmo de compra.", icon: "clock" },
  { key: "quotes", label: "Presupuestos accionables", explanation: "Presupuestos que todavía necesitan seguimiento o definición.", icon: "quote" },
  { key: "portfolio", label: "Cartera en observación", explanation: "Clientes en riesgo o perdidos; excluye la recompra preventiva normal.", icon: "trend" },
];

type DailyMissionsProps = {
  missions: CrmMission[];
  canRejectQuotes: boolean;
  defaultLane: SalesEngineLane;
  defaultNextFollowupOn: string;
  minFollowupOn: string;
  monthSalesTotal: number;
  prospectBase: SharedProspectBase;
  prospectError?: string;
};

export function DailyMissions({ missions, canRejectQuotes, defaultLane, defaultNextFollowupOn, minFollowupOn, monthSalesTotal, prospectBase, prospectError }: DailyMissionsProps) {
  const [activeLane, setActiveLane] = useState<SalesEngineLane>(defaultLane);
  const [activeInbox, setActiveInbox] = useState<SalesInboxKey | null>(null);
  const [viewMode, setViewMode] = useState<"today" | "backlog">("today");
  const [openActionsFor, setOpenActionsFor] = useState<string | null>(null);
  const [dismissMission, setDismissMission] = useState<CrmMission | null>(null);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [completionError, setCompletionError] = useState<{ missionId: string; message: string } | null>(null);
  const visibleMissions = activeInbox
    ? missionsForInbox(missions, activeInbox)
    : activeLane === "prospectos" ? [] : missionsForLane(missions, activeLane);
  const activeMeta = activeInbox
    ? INBOX_META.find((item) => item.key === activeInbox) ?? INBOX_META[0]
    : LANE_META.find((item) => item.lane === activeLane) ?? LANE_META[0];
  const queue = splitDailyMissionQueue(visibleMissions, 12);
  const displayedMissions = viewMode === "today" ? queue.today : queue.backlog;
  const urgent = displayedMissions.filter((mission) => mission.urgency === "ahora").length;
  const rejectingQuote = dismissMission?.kind === "presupuesto";

  async function submitRecontactDismissal(formData: FormData) {
    const result = dismissMission?.kind === "presupuesto"
      ? await dismissQuoteRecontactAction(formData)
      : await dismissCustomerRecontactAction(formData);
    if (result.error) {
      setDismissError(result.error);
      return;
    }
    setDismissError(null);
    setDismissMission(null);
  }

  async function submitMissionCompletion(formData: FormData) {
    const missionId = String(formData.get("missionKey") ?? "");
    try {
      const result = await completeSalesMissionAction(formData);
      if (result.error) {
        setCompletionError({ missionId, message: result.error });
        return;
      }
      setCompletionError(null);
    } catch {
      setCompletionError({ missionId, message: "No se pudo guardar el recontacto. Intentá nuevamente." });
    }
  }

  return (
    <div className="grid gap-4">
      <section aria-label="Bandejas de control comercial" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {INBOX_META.map((item) => {
          const count = missionsForInbox(missions, item.key).length;
          const selected = activeInbox === item.key;
          return (
            <button
              aria-controls="sales-missions-panel"
              aria-describedby={`inbox-explanation-${item.key}`}
              aria-label={`${item.label}: ${count} ${count === 0 ? "Al día" : "pendientes"}`}
              aria-pressed={selected}
              className={cn(
                "relative min-h-[7.5rem] overflow-hidden rounded-[18px] border p-4 text-left shadow-sm transition after:pointer-events-none after:absolute after:-right-10 after:-top-12 after:h-28 after:w-28 after:rounded-full after:bg-[#1769e8]/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#075ac7] focus-visible:ring-offset-2",
                selected ? "border-[#075ac7] bg-[#edf5ff] shadow-[0_12px_28px_rgba(7,90,199,0.14)]" : count === 0 ? "border-[#b9e4d0] bg-[#f2fbf7] hover:border-[#68c89b]" : "border-[#dce3ec] bg-white hover:border-[#9fc4ef] hover:bg-[#f8fbff]",
              )}
              key={item.key}
              onClick={() => { setActiveInbox(item.key); setViewMode("today"); }}
              type="button"
            >
              <div className="grid grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5">
                <span className={cn("grid h-12 w-12 place-items-center rounded-full", count === 0 ? "bg-[#e1f7ec] text-[#087a55]" : "bg-[#edf5ff] text-[#075ac7]")}><AppIcon className="h-5 w-5" name={item.icon} /></span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-extrabold uppercase tracking-wide text-[#526177]">{item.label}</span>
                  <span className={cn("mt-1 block text-2xl font-black tabular-nums", count === 0 ? "text-[#087a55]" : "text-[#0f172a]")}>{count}</span>
                  <span className={cn("mt-1 block text-xs", count === 0 ? "font-extrabold text-[#087a55]" : "font-bold text-[#64748b]")}>{count === 0 ? "Al día" : `${count} pendientes`}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-[#64748b]" id={`inbox-explanation-${item.key}`}>{item.explanation}</span>
                </span>
              </div>
              {item.key === "portfolio" ? <span className="mt-2 block text-[11px] font-bold text-[#64748b]">{formatCurrency(monthSalesTotal)} vendidos este mes</span> : null}
            </button>
          );
        })}
      </section>
      <section aria-label="Tipos de misión comercial" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" role="tablist">
        {LANE_META.map((item) => (
          <button
            aria-controls="sales-missions-panel"
            aria-selected={!activeInbox && activeLane === item.lane}
            className={cn(
              "rounded-[14px] border p-4 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#075ac7] focus-visible:ring-offset-2",
              !activeInbox && activeLane === item.lane
                ? "border-[#075ac7] bg-[#edf5ff] shadow-[0_12px_28px_rgba(7,90,199,0.12)]"
                : "border-[#dce3ec] bg-white hover:border-[#9fc4ef] hover:bg-[#f8fbff]",
            )}
            key={item.lane}
            onClick={() => { setActiveInbox(null); setActiveLane(item.lane); setViewMode("today"); }}
            role="tab"
            type="button"
          >
            <div className="flex items-center justify-between gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#075ac7]"><AppIcon className="h-4 w-4" name={item.icon} /></span><strong className="text-2xl font-black tabular-nums text-[#0f172a]">{item.lane === "prospectos" ? prospectBase.prospects.length : missionsForLane(missions, item.lane).length}</strong></div>
            <h2 className="mt-3 text-sm font-extrabold text-[#0f172a]">{item.label}</h2>
            <p className="mt-1 text-xs font-medium leading-relaxed text-[#64748b]">{item.explanation}</p>
          </button>
        ))}
      </section>
      {activeLane === "prospectos" && !activeInbox ? <ProspectBasePanel data={prospectBase} errorMessage={prospectError} /> : <Card className="overflow-hidden border-[#bcd8fa] shadow-[0_18px_44px_rgba(7,90,199,0.10)]" id="sales-missions-panel" role="tabpanel">
        <div className="grid gap-4 border-b border-[#dce8f7] bg-[linear-gradient(120deg,#075ac7_0%,#0b70df_58%,#1687e8_100%)] px-5 py-5 text-white lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div><div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.14em] text-blue-100"><span className="h-2 w-2 animate-pulse rounded-full bg-[#ffbf47]" />{activeInbox ? "Bandeja de control" : "Motor de ventas"}</div><h2 className="mt-2 text-2xl font-black tracking-[-0.025em]">{viewMode === "today" ? "Agenda de hoy" : "Backlog comercial"}</h2><p className="mt-1 max-w-2xl text-sm font-medium text-blue-50">{viewMode === "today" ? "El Motor elige 12 acciones como máximo, prioriza las oportunidades actuales y muestra una sola acción principal por cliente." : "Acá queda el resto de las oportunidades, sin perder documentos ni historial comercial."}</p></div>
          <div className="grid gap-2 sm:grid-cols-[auto_auto_auto] sm:items-center">
            <div className="inline-flex rounded-xl border border-white/25 bg-white/10 p-1" role="group" aria-label="Vista de misiones">
              <button aria-pressed={viewMode === "today"} className={cn("rounded-lg px-3 py-2 text-xs font-extrabold transition", viewMode === "today" ? "bg-white text-[#075ac7]" : "text-white hover:bg-white/10")} onClick={() => setViewMode("today")} type="button">Agenda de hoy · {queue.today.length}</button>
              <button aria-pressed={viewMode === "backlog"} className={cn("rounded-lg px-3 py-2 text-xs font-extrabold transition", viewMode === "backlog" ? "bg-white text-[#075ac7]" : "text-white hover:bg-white/10")} onClick={() => setViewMode("backlog")} type="button">Backlog · {queue.backlog.length}</button>
            </div>
            <div className="rounded-[14px] border border-white/25 bg-white/12 px-4 py-3 text-center backdrop-blur-sm"><div className="text-2xl font-black tabular-nums">{displayedMissions.length}</div><div className="text-xs font-bold text-blue-100">visibles · {urgent} urgentes</div></div>
            <div className="rounded-[14px] border border-white/20 bg-[#083f91]/25 px-4 py-3 text-center"><div className="text-2xl font-black tabular-nums">{visibleMissions.length}</div><div className="text-xs font-bold text-blue-100">pendientes totales</div></div>
          </div>
        </div>
        {displayedMissions.length ? (
          <ol className="divide-y divide-[#e4ebf4]">
            {displayedMissions.map((mission, index) => {
              const kind = KIND_META[mission.kind];
              const urgency = URGENCY_META[mission.urgency];
              return (
                <li className="grid gap-3 px-4 py-4 transition hover:bg-[#f8fbff] sm:grid-cols-[2.25rem_minmax(0,1fr)] sm:items-center sm:px-5 xl:grid-cols-[2.25rem_minmax(0,1fr)_minmax(22rem,auto)]" key={mission.id}>
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-[#edf5ff] text-sm font-black text-[#075ac7]">{index + 1}</span>
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={cn("rounded-full px-2 py-1 text-[11px] font-extrabold", urgency.classes)}>{urgency.label}</span><span className="inline-flex items-center gap-1 text-xs font-bold text-[#64748b]"><AppIcon className="h-3.5 w-3.5" name={kind.icon} />Origen: {kind.label}</span>{mission.completedBefore ? <span className="rounded-full bg-[#e8f8f0] px-2 py-1 text-[11px] font-extrabold text-[#087a55]">Seguimiento recurrente</span> : null}{(mission.relatedCount ?? 1) > 1 ? <span className="rounded-full bg-[#eef2f7] px-2 py-1 text-[11px] font-extrabold text-[#475569]">{mission.relatedCount} acciones relacionadas</span> : null}</div><h3 className="mt-2 text-base font-extrabold text-[#0f172a]">{mission.title}</h3><p className="mt-0.5 text-sm font-semibold text-[#475569]">{mission.reason}</p><p className="mt-0.5 text-xs font-medium text-[#7a8798]">{mission.detail}</p></div>
                  <div className="grid gap-2 sm:col-start-2 xl:col-start-auto">
                    <div className="flex flex-wrap gap-2 xl:justify-end">
                    {mission.kind === "cliente" || mission.kind === "presupuesto" ? (
                      <div className="grid justify-items-end gap-2">
                        <Button
                          aria-expanded={openActionsFor === mission.id}
                          aria-haspopup="menu"
                          aria-label={`Más acciones para ${mission.title}`}
                          onClick={() => setOpenActionsFor((current) => current === mission.id ? null : mission.id)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          …
                        </Button>
                        {openActionsFor === mission.id ? (
                          <div className="grid min-w-48 gap-1 rounded-xl border border-[#cbd8e8] bg-white p-2 shadow-lg" role="menu">
                            {mission.phone ? <ButtonLink href={`https://wa.me/${mission.phone}`} rel="noreferrer" role="menuitem" size="sm" target="_blank" variant="secondary">WhatsApp</ButtonLink> : null}
                            <ButtonLink href={mission.href} role="menuitem" size="sm" variant="secondary">{mission.kind === "cliente" ? "Ficha 360°" : mission.actionLabel}</ButtonLink>
                            {mission.kind === "cliente" || canRejectQuotes ? <Button
                              className="text-[#b42318]"
                              onClick={() => {
                                setDismissError(null);
                                setDismissMission(mission);
                                setOpenActionsFor(null);
                              }}
                              role="menuitem"
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              {mission.kind === "presupuesto" ? "Rechazar presupuesto" : "Eliminar recontacto"}
                            </Button> : null}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <>
                        {mission.phone ? <ButtonLink href={`https://wa.me/${mission.phone}`} rel="noreferrer" size="sm" target="_blank" variant="secondary">WhatsApp</ButtonLink> : null}
                        <ButtonLink href={mission.href} size="sm" variant="secondary">{mission.actionLabel}</ButtonLink>
                      </>
                    )}
                    </div>
                    <form action={submitMissionCompletion} className="flex flex-wrap items-end gap-2 rounded-xl border border-[#cfe0f4] bg-[#f8fbff] p-2.5">
                      <input name="missionKey" type="hidden" value={mission.id} />
                      <input name="kind" type="hidden" value={mission.kind} />
                      <input name="entityId" type="hidden" value={mission.entityId} />
                      <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg bg-white px-3 text-sm font-extrabold text-[#0f172a] shadow-sm">
                        <input className="h-4 w-4 accent-[#087a55]" name="completed" required type="checkbox" value="yes" />
                        Realizada
                      </label>
                      <label className="grid gap-1 text-[11px] font-bold text-[#64748b]">
                        Volver a sugerir
                        <input className="h-9 rounded-lg border border-[#cbd8e8] bg-white px-2 text-sm font-bold text-[#0f172a]" defaultValue={defaultNextFollowupOn} min={minFollowupOn} name="nextFollowupOn" required type="date" />
                      </label>
                      <Button size="sm" type="submit">Guardar</Button>
                      {completionError?.missionId === mission.id ? <p className="basis-full rounded-lg border border-red-200 bg-red-50 p-2 text-xs font-bold text-red-800" role="alert">{completionError.message}</p> : null}
                    </form>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : <div className="grid place-items-center gap-2 px-6 py-12 text-center"><span className="grid h-12 w-12 place-items-center rounded-full bg-[#e8f8f0] text-[#087a55]"><AppIcon name="chart" /></span><strong className="text-lg text-[#087a55]">{activeMeta.label}: Al día</strong><p className="max-w-md text-sm text-[#64748b]">No quedan acciones pendientes en esta bandeja. El motor seguirá revisando las señales comerciales.</p><Link className="mt-2 text-sm font-extrabold text-[#075ac7] hover:underline" href="/customers">Consultar clientes</Link></div>}
      </Card>}
      {dismissMission ? (
        <div aria-labelledby="dismiss-recontact-title" aria-modal="true" className="fixed inset-0 z-[90] grid place-items-center p-4" role="dialog">
          <button aria-label={rejectingQuote ? "Cerrar rechazo del presupuesto" : "Cerrar eliminación de recontacto"} className="absolute inset-0 bg-[#0f172a]/45" onClick={() => setDismissMission(null)} type="button" />
          <Card className="relative z-10 grid w-full max-w-lg gap-5 p-5 sm:p-6">
            <div>
              <h2 className="text-xl font-black text-[#0f172a]" id="dismiss-recontact-title">{rejectingQuote ? "Rechazar presupuesto" : "Eliminar recontacto"}</h2>
              <p className="mt-1 text-sm font-medium text-[#64748b]">{rejectingQuote ? "El presupuesto pasará a Rechazado de forma definitiva." : `Indicá por qué ${dismissMission.title.toLocaleLowerCase("es")} ya no debe aparecer en este ciclo.`}</p>
            </div>
            <form action={submitRecontactDismissal} className="grid gap-4">
              <input name="missionKey" type="hidden" value={dismissMission.id} />
              <input name="entityId" type="hidden" value={dismissMission.entityId} />
              <input name="customerId" type="hidden" value={dismissMission.entityId} />
              {rejectingQuote ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                  <strong className="block">El cliente rechazó el presupuesto</strong>
                  <span className="mt-1 block text-xs leading-relaxed">El documento y su historial seguirán disponibles en Presupuestos.</span>
                </div>
              ) : <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-extrabold text-[#0f172a]">Motivo</legend>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#cbd8e8] p-3 hover:bg-[#f8fbff]">
                  <input className="mt-1 h-4 w-4 accent-[#075ac7]" name="reason" required type="radio" value="already_customer" />
                  <span><strong className="block text-sm text-[#0f172a]">El cliente ya nos compra</strong><span className="mt-0.5 block text-xs leading-relaxed text-[#64748b]">Se oculta este ciclo. Si más adelante deja de comprar, el Motor volverá a sugerirlo según su ritmo.</span></span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#cbd8e8] p-3 hover:bg-[#f8fbff]">
                  <input className="mt-1 h-4 w-4 accent-[#b42318]" name="reason" required type="radio" value="service_rejected" />
                  <span><strong className="block text-sm text-[#0f172a]">El cliente rechazó el servicio</strong><span className="mt-0.5 block text-xs leading-relaxed text-[#64748b]">No volverá a aparecer automáticamente como recontacto.</span></span>
                </label>
              </fieldset>}
              {dismissError ? <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800" role="alert">{dismissError}</p> : null}
              <div className="flex justify-end gap-2">
                <Button onClick={() => setDismissMission(null)} type="button" variant="secondary">Cancelar</Button>
                <Button type="submit">{rejectingQuote ? "Confirmar rechazo" : "Confirmar eliminación"}</Button>
              </div>
            </form>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
