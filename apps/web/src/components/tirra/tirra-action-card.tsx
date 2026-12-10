"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import type { TirraActionResponse, TirraChatController, TirraClientProposal } from "@/components/tirra/tirra-chat-controller";

function details(proposal: TirraClientProposal) {
  const payload = proposal.payload;
  if (proposal.actionType === "calendar_reminder") {
    return [String(payload.title ?? "Recordatorio"), new Date(String(payload.deadline)).toLocaleString("es-AR")];
  }
  if(proposal.actionType==='prospect_assign')return [String(payload.leadName),`De ${String(payload.effectivePreviousSeller||payload.expectedSeller||'sin responsable')} a ${String(payload.sellerName)}`];
  if(payload.assignedSellerName)return [String(payload.name),[
    `Responsable: ${String(payload.assignedSellerName)}`,
    payload.phone?`Teléfono: ${String(payload.phone)}`:'',
    payload.email?`Correo: ${String(payload.email)}`:'',
    payload.locality?`Localidad: ${String(payload.locality)}`:'',
    payload.businessSegment?`Rubro: ${String(payload.businessSegment)}`:'',
    payload.notes?`Notas: ${String(payload.notes)}`:'',
  ].filter(Boolean).join('\n')];
  return [String(payload.name ?? "Prospecto"), String(payload.phone || payload.email || payload.locality || "Sin datos adicionales")];
}

export function TirraActionCard({ proposal: initial, controller }: { proposal: TirraClientProposal; controller: TirraChatController }) {
  const { recoverAction } = controller;
  const [proposal, setProposal] = useState(initial);
  const [duplicates, setDuplicates] = useState<TirraActionResponse["duplicates"]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [title, subtitle] = details(proposal);

  useEffect(() => {
    let active = true;
    void recoverAction(initial.id).then((response) => {
      if (active && response.proposal) setProposal(response.proposal);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [recoverAction, initial.id]);

  async function onConfirm(forceDuplicate = false) {
    setBusy(true);
    setError("");
    try {
      const response = await controller.confirmAction(proposal.id, forceDuplicate);
      if (response.duplicates?.length) setDuplicates(response.duplicates);
      if (response.proposal) setProposal(response.proposal);
      if (response.result) setProposal((current) => ({ ...current, status: "confirmed", result: response.result ?? null }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo confirmar");
    } finally {
      setBusy(false);
    }
  }

  async function onCancel() {
    setBusy(true);
    setError("");
    try {
      const response = await controller.cancelAction(proposal.id);
      if (response.proposal) setProposal(response.proposal);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo cancelar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-xl border border-[#b9d4fb] bg-[#f4f8ff] p-3" aria-label="Acción propuesta por LA TIRRA">
      <div>
        <div className="text-xs font-black uppercase tracking-wide text-[#075ac7]">Requiere tu confirmación</div>
        <div className="mt-1 font-bold text-[#0f172a]">{title}</div>
        <div className="whitespace-pre-wrap text-xs text-[#475569]">{subtitle}</div>
      </div>
      {duplicates?.length ? (
        <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] p-2 text-xs text-[#92400e]">
          Ya existe: {duplicates.map((item) => item.name).join(", ")}. Revisá antes de duplicarlo.
        </div>
      ) : null}
      {error ? <div className="text-xs font-semibold text-[#b91c1c]">{error}</div> : null}
      {proposal.status === "confirmed" && proposal.result ? (
        <Link className="text-sm font-bold text-[#075ac7] underline" href={proposal.result.href}>{proposal.result.message}</Link>
      ) : proposal.status === "cancelled" ? (
        <div className="text-xs font-bold text-[#64748b]">Acción cancelada</div>
      ) : proposal.status === "pending" ? (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void onConfirm(Boolean(duplicates?.length))} size="sm" type="button">
            {duplicates?.length ? "Crear de todas formas" : "Confirmar"}
          </Button>
          <Button disabled={busy} onClick={() => void onCancel()} size="sm" type="button" variant="secondary">Cancelar</Button>
        </div>
      ) : proposal.status === "failed" ? (
        <div className="text-xs font-bold text-[#b91c1c]">{proposal.errorMessage || "No se pudo completar esta propuesta."}</div>
      ) : proposal.status === "expired" ? (
        <div className="text-xs font-bold text-[#b91c1c]">La propuesta venció. Pedile a LA TIRRA que la prepare nuevamente.</div>
      ) : (
        <div className="text-xs font-bold text-[#b91c1c]">La propuesta no está disponible.</div>
      )}
    </section>
  );
}

