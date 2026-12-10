"use client";

import { useActionState, useMemo, useState } from "react";
import { AppIcon, Button, Card, Input, Select, Textarea } from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import type { SharedProspectBase } from "@/lib/prospect-base";
import { excludeProspectAction, markProspectContactedAction, transferProspectAction, updateProspectNotesAction } from "./actions";

const SOURCE_LABELS = {
  client: "Cliente inactivo",
  lead: "CRM",
  quote: "Presupuesto",
  storefront: "Tienda",
  external: "Base importada",
} as const;

function formatDate(value: string | null) {
  if (!value) return "";
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}

function ProspectContactForm({ prospect }: { prospect: SharedProspectBase["prospects"][number] }) {
  const [state, action] = useActionState(markProspectContactedAction, {});
  const disabled = prospect.contacted || !prospect.canManageAssignment;
  return (
    <form action={action} className="grid gap-1">
      <input name="prospectKey" type="hidden" value={prospect.sourceKey} />
      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-extrabold">
        <input checked={prospect.contacted} className="h-5 w-5 accent-[#087a55]" disabled={disabled} name="contacted" onChange={(event) => event.currentTarget.form?.requestSubmit()} type="checkbox" value="yes" />
        Contactado
      </label>
      {!prospect.canManageAssignment ? <span className="text-[11px] text-[#8b5e00]">Asignado a {prospect.assignedSellerName}</span> : null}
      {prospect.contacted ? <span className="text-[11px]" title="Quién lo contactó">{prospect.contactedBy}<br />{formatDate(prospect.contactedAt)}</span> : null}
      {state.error ? <span className="text-[11px] font-bold text-[#b42318]">{state.error}</span> : null}
    </form>
  );
}

export function ProspectBasePanel({ data, errorMessage = "" }: { data: SharedProspectBase; errorMessage?: string }) {
  const [query, setQuery] = useState("");
  const [segment, setSegment] = useState("");
  const [contactState, setContactState] = useState("pending");
  const [assignmentState, setAssignmentState] = useState("unassigned");
  const [limit, setLimit] = useState(60);
  const segments = useMemo(
    () => [...new Set(data.prospects.map((prospect) => prospect.businessSegment?.trim()).filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b, "es")),
    [data.prospects],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    return data.prospects.filter((prospect) => {
      if (segment && prospect.businessSegment !== segment) return false;
      if (contactState === "pending" && prospect.contacted) return false;
      if (contactState === "contacted" && !prospect.contacted) return false;
      if (assignmentState === "mine" && prospect.assignedSellerId !== data.currentSellerId) return false;
      if (assignmentState === "unassigned" && prospect.assignedSellerId) return false;
      if (assignmentState.startsWith("seller:") && prospect.assignedSellerId !== assignmentState.slice(7)) return false;
      if (!needle) return true;
      return [prospect.name, prospect.phone, prospect.email, prospect.locality, prospect.address, prospect.businessSegment]
        .join(" ")
        .toLocaleLowerCase("es")
        .includes(needle);
    });
  }, [assignmentState, contactState, data.currentSellerId, data.prospects, query, segment]);
  const visible = filtered.slice(0, limit);

  return (
    <Card className="overflow-hidden border-[#bcd8fa] shadow-[0_18px_44px_rgba(7,90,199,0.10)]" id="sales-missions-panel" role="tabpanel">
      <div className="grid gap-4 border-b border-[#dce8f7] bg-[linear-gradient(120deg,#075ac7_0%,#0b70df_58%,#1687e8_100%)] px-5 py-5 text-white lg:grid-cols-[1fr_auto] lg:items-center">
        <div>
          <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-blue-100">Ronda compartida #{data.roundNumber}</div>
          <h2 className="mt-2 text-2xl font-black">Base de prospectos</h2>
          <p className="mt-1 text-sm font-medium text-blue-50">Una sola lista para todo el equipo. Cada contacto registra vendedor, fecha y hora.</p>
        </div>
        <div className="flex gap-2">
          <div className="rounded-xl border border-white/25 bg-white/12 px-4 py-2 text-center"><strong className="block text-xl">{data.pendingCount}</strong><span className="text-xs">pendientes</span></div>
          <div className="rounded-xl border border-white/25 bg-white/12 px-4 py-2 text-center"><strong className="block text-xl">{data.contactedCount}</strong><span className="text-xs">contactados</span></div>
        </div>
      </div>

      {errorMessage ? <div className="border-b border-[#f1c9c5] bg-[#fff3f2] px-4 py-3 text-sm font-bold text-[#b42318]">{errorMessage}</div> : null}

      <div className="grid gap-3 border-b border-[#e4ebf4] bg-[#f8fbff] p-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_14rem_12rem_14rem]">
        <Input aria-label="Buscar prospecto" onChange={(event) => { setQuery(event.target.value); setLimit(60); }} placeholder="Buscar por nombre, teléfono, email o zona" value={query} />
        <Select aria-label="Filtrar por rubro" onChange={(event) => { setSegment(event.target.value); setLimit(60); }} value={segment}>
          <option value="">Todos los rubros</option>
          {segments.map((value) => <option key={value} value={value}>{value}</option>)}
        </Select>
        <Select aria-label="Filtrar por contacto" onChange={(event) => { setContactState(event.target.value); setLimit(60); }} value={contactState}>
          <option value="pending">Pendientes</option>
          <option value="contacted">Contactados</option>
          <option value="all">Todos</option>
        </Select>
        <Select aria-label="Filtrar por asignación" onChange={(event) => { setAssignmentState(event.target.value); setLimit(60); }} value={assignmentState}>
          <option value="unassigned">Sin asignar</option>
          <option value="mine">Prospectos propios</option>
          <option value="all">Todas las asignaciones</option>
          {data.sellerOptions.map((seller) => <option key={seller.id} value={`seller:${seller.id}`}>{seller.name}</option>)}
        </Select>
      </div>

      <div className="hidden grid-cols-[minmax(14rem,1.5fr)_minmax(12rem,1fr)_minmax(10rem,.8fr)_minmax(9rem,.7fr)_8rem] gap-3 border-b border-[#e4ebf4] px-4 py-3 text-xs font-extrabold uppercase tracking-wide text-[#64748b] xl:grid">
        <span>Nombre</span><span>Teléfono / Email</span><span>Rubro</span><span>Presupuestos</span><span>Contactado</span>
      </div>
      {visible.length ? (
        <ol className="divide-y divide-[#e4ebf4]">
          {visible.map((prospect) => (
            <li className={prospect.contacted ? "bg-[#f8fafc] text-[#64748b]" : "bg-white"} key={prospect.sourceKey}>
              <div className="grid gap-3 px-4 py-4 xl:grid-cols-[minmax(14rem,1.5fr)_minmax(12rem,1fr)_minmax(10rem,.8fr)_minmax(9rem,.7fr)_8rem] xl:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">{prospect.sources.map((source) => <span className="rounded-full bg-[#edf5ff] px-2 py-0.5 text-[10px] font-extrabold text-[#075ac7]" key={source}>{SOURCE_LABELS[source]}</span>)}</div>
                  <h3 className="mt-1.5 truncate text-sm font-extrabold text-[#0f172a]">{prospect.name}</h3>
                  <p className="mt-0.5 text-xs">{prospect.address || prospect.locality || "Sin ubicación"}</p>
                  <p className="mt-1 text-xs font-bold text-[#8b5e00]">{prospect.lastPurchaseAt ? `Última compra: ${prospect.lastPurchaseAt.slice(0, 10)}` : "Nunca compró"}</p>
                </div>
                <div className="grid gap-1 text-xs">
                  <span><b>Teléfono:</b> {prospect.phone || "Sin dato"}</span>
                  <span><b>Email:</b> {prospect.email || "Sin dato"}</span>
                  {prospect.phone ? <a className="inline-flex items-center gap-1 font-extrabold text-[#087a55] hover:underline" href={`/api/prospects/claim-whatsapp?key=${encodeURIComponent(prospect.sourceKey)}`} rel="noreferrer" target="_blank"><AppIcon className="h-3.5 w-3.5" name="user" />WhatsApp</a> : null}
                  <span className="font-bold text-[#475569]">{prospect.assignedSellerId ? `Asignado a ${prospect.assignedSellerName}` : "Sin asignar"}</span>
                </div>
                <div className="text-xs"><b className="xl:hidden">Rubro: </b>{prospect.businessSegment || "Sin clasificar"}</div>
                <div className="text-xs">
                  <b>{prospect.quoteCount ?? 0}</b> presupuestos
                  {prospect.lastQuoteAmount ? <span className="block">Último: {formatCurrency(prospect.lastQuoteAmount)}</span> : null}
                </div>
                <ProspectContactForm prospect={prospect} />
              </div>
              <details className="border-t border-[#edf1f6] px-4 py-2 text-xs">
                <summary className="cursor-pointer font-extrabold text-[#075ac7]">Observaciones y acciones</summary>
                <div className="mt-3 grid gap-4 lg:grid-cols-3">
                  <form action={updateProspectNotesAction} className="grid gap-2">
                    <input name="prospectKey" type="hidden" value={prospect.sourceKey} />
                    <label className="font-bold" htmlFor={`notes-${prospect.sourceKey}`}>Observaciones</label>
                    <Textarea defaultValue={prospect.sharedNotes || prospect.notes} id={`notes-${prospect.sourceKey}`} maxLength={2000} name="notes" rows={3} />
                    <Button className="justify-self-start" size="sm" type="submit">Guardar observaciones</Button>
                  </form>
                  {prospect.canManageAssignment ? <form action={transferProspectAction} className="grid content-start gap-2 rounded-xl border border-[#cfe0f5] bg-[#f7fbff] p-3">
                    <input name="prospectKey" type="hidden" value={prospect.sourceKey} />
                    <strong className="text-[#075ac7]">Asignar o transferir</strong>
                    <Select defaultValue={prospect.assignedSellerId ?? ""} name="sellerId" required>
                      <option value="">Elegir vendedor</option>
                      {data.sellerOptions.map((seller) => <option key={seller.id} value={seller.id}>{seller.name}</option>)}
                    </Select>
                    <Button className="justify-self-start" size="sm" type="submit" variant="secondary">Guardar asignación</Button>
                  </form> : <div className="rounded-xl border border-[#e4ebf4] bg-[#f8fafc] p-3 text-[#64748b]">La reasignación debe hacerla {prospect.assignedSellerName} o un administrador.</div>}
                  <form action={excludeProspectAction} className="grid content-start gap-2 rounded-xl border border-[#f2d2cf] bg-[#fff8f7] p-3">
                    <input name="prospectKey" type="hidden" value={prospect.sourceKey} />
                    <strong className="text-[#9f261c]">Eliminar de Base prospectos</strong>
                    <Select name="reason" required><option value="">Elegir motivo</option><option value="already_customer">El cliente ya nos compra</option><option value="service_rejected">Rechazó el servicio</option></Select>
                    <Input maxLength={300} name="notes" placeholder="Aclaración opcional" />
                    <Button className="justify-self-start" size="sm" type="submit" variant="secondary">Excluir sin borrar historial</Button>
                  </form>
                </div>
              </details>
            </li>
          ))}
        </ol>
      ) : <div className="grid place-items-center gap-2 px-6 py-12 text-center"><AppIcon className="h-8 w-8 text-[#087a55]" name="user" /><strong>No hay prospectos para este filtro</strong></div>}
      {filtered.length > visible.length ? <div className="flex justify-center border-t border-[#e4ebf4] p-4"><Button onClick={() => setLimit((value) => value + 60)} type="button" variant="secondary">Mostrar 60 más</Button></div> : null}
    </Card>
  );
}
