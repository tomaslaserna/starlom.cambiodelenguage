"use client";

import { useState } from "react";
import Link from "next/link";
import { AppIcon, Button, ButtonLink, Card, cn } from "@/components/ui";
import type { AppIconName } from "@/components/ui/app-icon";
import { missionsForLane } from "@/lib/crm-missions";
import type { CrmMission, CrmMissionKind, CrmMissionLane, CrmMissionUrgency } from "@/lib/crm-missions";
import type { SharedProspectBase } from "@/lib/prospect-base";
import { completeSalesMissionAction, dismissCustomerRecontactAction } from "./actions";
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
  { lane: "presupuestos", label: "Presupuestos", explanation: "Presupuestos, prospectos y listas enviadas.", icon: "quote" },
  { lane: "prospectos", label: "Base prospectos", explanation: "Contactos compartidos sin compra o con más de 90 días.", icon: "user" },
  { lane: "recompra", label: "Recompra", explanation: "Clientes en fecha de reposición o con demora inicial.", icon: "clock" },
  { lane: "reactivacion", label: "Reactivación", explanation: "Clientes perdidos que se alejaron de su ritmo habitual.", icon: "trend" },
];

type DailyMissionsProps = {
  missions: CrmMission[];
  defaultLane: SalesEngineLane;
  defaultNextFollowupOn: string;
  minFollowupOn: string;
  prospectBase: SharedProspectBase;
  prospectError?: string;
};

export function DailyMissions({ missions, defaultLane, defaultNextFollowupOn, minFollowupOn, prospectBase, prospectError }: DailyMissionsProps) {
  const [activeLane, setActiveLane] = useState<SalesEngineLane>(defaultLane);
  const [openActionsFor, setOpenActionsFor] = useState<string | null>(null);
  const [dismissMission, setDismissMission] = useState<CrmMission | null>(null);
  const visibleMissions = activeLane === "prospectos" ? [] : missionsForLane(missions, activeLane);
  const activeMeta = LANE_META.find((item) => item.lane === activeLane) ?? LANE_META[0];
  const urgent = visibleMissions.filter((mission) => mission.urgency === "ahora").length;

  async function submitRecontactDismissal(formData: FormData) {
    await dismissCustomerRecontactAction(formData);
    setDismissMission(null);
  }

  return (
    <div className="grid gap-4">
      <section aria-label="Tipos de misión comercial" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="tablist">
        {LANE_META.map((item) => (
          <button
            aria-controls="sales-missions-panel"
            aria-selected={activeLane === item.lane}
            className={cn(
              "rounded-[14px] border p-4 text-left shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#075ac7] focus-visible:ring-offset-2",
              activeLane === item.lane
                ? "border-[#075ac7] bg-[#edf5ff] shadow-[0_12px_28px_rgba(7,90,199,0.12)]"
                : "border-[#dce3ec] bg-white hover:border-[#9fc4ef] hover:bg-[#f8fbff]",
            )}
            key={item.lane}
            onClick={() => setActiveLane(item.lane)}
            role="tab"
            type="button"
          >
            <div className="flex items-center justify-between gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-white text-[#075ac7]"><AppIcon className="h-4 w-4" name={item.icon} /></span><strong className="text-2xl font-black tabular-nums text-[#0f172a]">{item.lane === "prospectos" ? prospectBase.prospects.length : missionsForLane(missions, item.lane).length}</strong></div>
            <h2 className="mt-3 text-sm font-extrabold text-[#0f172a]">{item.label}</h2>
            <p className="mt-1 text-xs font-medium leading-relaxed text-[#64748b]">{item.explanation}</p>
          </button>
        ))}
      </section>
      {activeLane === "prospectos" ? <ProspectBasePanel data={prospectBase} errorMessage={prospectError} /> : <Card className="overflow-hidden border-[#bcd8fa] shadow-[0_18px_44px_rgba(7,90,199,0.10)]" id="sales-missions-panel" role="tabpanel">
        <div className="flex flex-col gap-4 border-b border-[#dce8f7] bg-[linear-gradient(120deg,#075ac7_0%,#0b70df_58%,#1687e8_100%)] px-5 py-5 text-white sm:flex-row sm:items-center sm:justify-between">
          <div><div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.14em] text-blue-100"><span className="h-2 w-2 animate-pulse rounded-full bg-[#ffbf47]" />Motor de ventas</div><h2 className="mt-2 text-2xl font-black tracking-[-0.025em]">Misiones de hoy</h2><p className="mt-1 max-w-2xl text-sm font-medium text-blue-50">Cada misión permanece hasta marcarla como realizada. Al cerrarla elegís cuándo debe volver a aparecer.</p></div>
          <div className="rounded-[14px] border border-white/25 bg-white/12 px-4 py-3 text-center backdrop-blur-sm"><div className="text-2xl font-black tabular-nums">{visibleMissions.length}</div><div className="text-xs font-bold text-blue-100">misiones · {urgent} urgentes</div></div>
        </div>
        {visibleMissions.length ? (
          <ol className="divide-y divide-[#e4ebf4]">
            {visibleMissions.map((mission, index) => {
              const kind = KIND_META[mission.kind];
              const urgency = URGENCY_META[mission.urgency];
              return (
                <li className="grid gap-3 px-4 py-4 transition hover:bg-[#f8fbff] sm:grid-cols-[2.25rem_minmax(0,1fr)] sm:items-center sm:px-5 xl:grid-cols-[2.25rem_minmax(0,1fr)_minmax(22rem,auto)]" key={mission.id}>
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-[#edf5ff] text-sm font-black text-[#075ac7]">{index + 1}</span>
                  <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className={cn("rounded-full px-2 py-1 text-[11px] font-extrabold", urgency.classes)}>{urgency.label}</span><span className="inline-flex items-center gap-1 text-xs font-bold text-[#64748b]"><AppIcon className="h-3.5 w-3.5" name={kind.icon} />{kind.label}</span>{mission.completedBefore ? <span className="rounded-full bg-[#e8f8f0] px-2 py-1 text-[11px] font-extrabold text-[#087a55]">Seguimiento recurrente</span> : null}</div><h3 className="mt-2 text-base font-extrabold text-[#0f172a]">{mission.title}</h3><p className="mt-0.5 text-sm font-semibold text-[#475569]">{mission.reason}</p><p className="mt-0.5 text-xs font-medium text-[#7a8798]">{mission.detail}</p></div>
                  <div className="grid gap-2 sm:col-start-2 xl:col-start-auto">
                    <div className="flex flex-wrap gap-2 xl:justify-end">
                    {mission.kind === "cliente" ? (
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
                            <ButtonLink href={mission.href} role="menuitem" size="sm" variant="secondary">Ficha 360°</ButtonLink>
                            <Button
                              className="text-[#b42318]"
                              onClick={() => {
                                setDismissMission(mission);
                                setOpenActionsFor(null);
                              }}
                              role="menuitem"
                              size="sm"
                              type="button"
                              variant="secondary"
                            >
                              Eliminar recontacto
                            </Button>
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
                    <form action={completeSalesMissionAction} className="flex flex-wrap items-end gap-2 rounded-xl border border-[#cfe0f4] bg-[#f8fbff] p-2.5">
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
                    </form>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : <div className="grid place-items-center gap-2 px-6 py-12 text-center"><span className="grid h-12 w-12 place-items-center rounded-full bg-[#e8f8f0] text-[#087a55]"><AppIcon name="chart" /></span><strong className="text-lg text-[#0f172a]">{activeMeta.label} al día</strong><p className="max-w-md text-sm text-[#64748b]">No hay misiones justificadas en esta pestaña. El motor seguirá revisando las señales comerciales.</p><Link className="mt-2 text-sm font-extrabold text-[#075ac7] hover:underline" href="/customers">Consultar clientes</Link></div>}
      </Card>}
      {dismissMission ? (
        <div aria-labelledby="dismiss-recontact-title" aria-modal="true" className="fixed inset-0 z-[90] grid place-items-center p-4" role="dialog">
          <button aria-label="Cerrar eliminación de recontacto" className="absolute inset-0 bg-[#0f172a]/45" onClick={() => setDismissMission(null)} type="button" />
          <Card className="relative z-10 grid w-full max-w-lg gap-5 p-5 sm:p-6">
            <div>
              <h2 className="text-xl font-black text-[#0f172a]" id="dismiss-recontact-title">Eliminar recontacto</h2>
              <p className="mt-1 text-sm font-medium text-[#64748b]">Indicá por qué {dismissMission.title.toLocaleLowerCase("es")} ya no debe aparecer en este ciclo.</p>
            </div>
            <form action={submitRecontactDismissal} className="grid gap-4">
              <input name="missionKey" type="hidden" value={dismissMission.id} />
              <input name="customerId" type="hidden" value={dismissMission.entityId} />
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-extrabold text-[#0f172a]">Motivo</legend>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#cbd8e8] p-3 hover:bg-[#f8fbff]">
                  <input className="mt-1 h-4 w-4 accent-[#075ac7]" name="reason" required type="radio" value="already_customer" />
                  <span><strong className="block text-sm text-[#0f172a]">El cliente ya nos compra</strong><span className="mt-0.5 block text-xs leading-relaxed text-[#64748b]">Se oculta este ciclo. Si más adelante deja de comprar, el Motor volverá a sugerirlo según su ritmo.</span></span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#cbd8e8] p-3 hover:bg-[#f8fbff]">
                  <input className="mt-1 h-4 w-4 accent-[#b42318]" name="reason" required type="radio" value="service_rejected" />
                  <span><strong className="block text-sm text-[#0f172a]">El cliente rechazó el servicio</strong><span className="mt-0.5 block text-xs leading-relaxed text-[#64748b]">No volverá a aparecer automáticamente como recontacto.</span></span>
                </label>
              </fieldset>
              <div className="flex justify-end gap-2">
                <Button onClick={() => setDismissMission(null)} type="button" variant="secondary">Cancelar</Button>
                <Button type="submit">Confirmar eliminación</Button>
              </div>
            </form>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
