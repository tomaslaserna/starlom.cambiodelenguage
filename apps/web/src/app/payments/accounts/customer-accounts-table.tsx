"use client";

import { CustomerReputation } from "@/components/customer-reputation";
import type { Reputation } from "@/lib/customer-reputation";
import Link from "next/link";
import { Fragment, useState } from "react";
import { cn, DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow, EmptyState } from "@/components/ui";
import type { OpenCustomerAccount } from "@/lib/customer-accounts";
import { formatCurrency, formatDate } from "@/lib/format";
import { customerAccountSituation, customerAccountAging } from "@/lib/customer-account-presentation";

export function CustomerAccountsTable({ accounts, scores, searching, byDelay, delayLink, balanceLink }: { accounts: OpenCustomerAccount[]; scores: Record<string, Reputation>; searching: boolean; byDelay: boolean; delayLink: string; balanceLink: string }) {
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    <DataTable caption="Cuentas corrientes de clientes" minWidth="650px" mobileCards tableLabel="Cuentas corrientes de clientes">
        <DataTableHeader><DataTableRow><DataTableHead>Reputación</DataTableHead><DataTableHead>Cliente</DataTableHead><DataTableHead aria-sort={byDelay ? "descending" : "none"}><Link href={delayLink} className="text-blue-700 hover:underline">Días de mora {byDelay ? "↓" : "↕"}</Link></DataTableHead><DataTableHead align="right" aria-sort={byDelay ? "none" : "descending"}><Link href={balanceLink} className="text-blue-700 hover:underline">Saldo {byDelay ? "↕" : "↓"}</Link></DataTableHead><DataTableHead><span className="sr-only">Detalle</span></DataTableHead></DataTableRow></DataTableHeader>
        <DataTableBody>
          {accounts.map((account) => {
            const status = customerAccountSituation(account);
            const open = expanded === account.clientId;
            const name = account.name || "Sin nombre";
            return (
              <Fragment key={account.clientId}>
                <DataTableRow className={cn(open && "bg-blue-50/30")}>
                  <DataTableCell className="whitespace-nowrap" data-label="Reputación"><CustomerReputation value={scores[account.clientId]} compact /></DataTableCell>
                  <DataTableCell data-label="Cliente" data-mobile-primary>
                    <Link className="block font-semibold text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-500" href={`/payments/accounts/${account.clientId}`}>{name}</Link>
                  </DataTableCell>
                  <DataTableCell data-label="Días de mora"><span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset", status.className)}>{account.overdueDays > 0 ? `${account.overdueDays} ${account.overdueDays === 1 ? "día" : "días"}` : status.label}</span></DataTableCell>
                  <DataTableCell align="right" className="whitespace-nowrap" data-label="Saldo">
                    <strong className={cn("text-base font-semibold tracking-tight tabular-nums", account.balance < 0 ? "text-emerald-700" : "text-slate-900")}>{formatCurrency(Math.abs(account.balance))}</strong>
                    {account.balance < 0 ? <span className="mt-0.5 block text-[11px] text-emerald-700">a favor</span> : null}
                  </DataTableCell>
                  <DataTableCell align="right" data-label="Detalle" data-mobile-actions>
                    <button type="button" onClick={() => setExpanded(open ? null : account.clientId)} aria-expanded={open} aria-controls={`aging-${account.clientId}`} aria-label={`${open ? "Ocultar" : "Ver"} detalle de ${name}`} className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-500">
                      {open ? "Cerrar" : "Ver detalle"}<span aria-hidden="true">{open ? "⌃" : "⌄"}</span>
                    </button>
                  </DataTableCell>
                </DataTableRow>
                <DataTableRow id={`aging-${account.clientId}`} hidden={!open}>
                  <DataTableCell colSpan={5} className="border-t border-blue-100 bg-blue-50/30 px-5 py-5" data-mobile-empty>
                    <p className="mb-2 text-xs text-slate-600">{account.sellerName || "Sin vendedor"} · Últ. movimiento {formatDate(account.lastMovementDate)} · {account.paymentTermDays == null ? "Sin plazo cargado" : account.paymentTermDays === 0 ? "Contado" : `Plazo pactado: ${account.paymentTermDays} días`}</p>
                    <p className="text-xs font-semibold text-slate-700">Antigüedad del saldo</p>
                    {account.balance > 0 ? (
                      <>
                        <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2">
                          {customerAccountAging(account.aging).map(({ label, amount }) => (
                            <div key={label} className={cn("min-w-0 rounded-lg border p-3", amount > 0 ? "border-slate-200 bg-white" : "border-transparent bg-slate-100/60")}>
                              <dt className="text-xs text-slate-500">{label}</dt>
                              <dd className={cn("mt-2 whitespace-nowrap text-sm font-semibold tabular-nums", amount > 0 ? "text-slate-900" : "text-slate-400")}>{formatCurrency(amount)}</dd>
                            </div>
                          ))}
                        </dl>
                      </>
                    ) : <p className="mt-2 text-sm text-slate-600">{account.balance < 0 ? "El cliente tiene saldo a favor. No hay deuda pendiente de cobro." : "La cuenta está saldada. Su historial sigue disponible para consulta."}</p>}
                    <Link className="mt-4 inline-flex min-h-9 items-center text-sm font-semibold text-blue-700 underline-offset-2 hover:underline" href={`/payments/accounts/${account.clientId}`}>Abrir cuenta corriente →</Link>
                  </DataTableCell>
                </DataTableRow>
              </Fragment>
            );
          })}
          {accounts.length === 0 ? <DataTableRow><DataTableCell colSpan={5} className="px-5 py-8" data-mobile-empty><EmptyState title={searching ? "Sin resultados" : "Sin cuentas abiertas"} description={searching ? "Ninguna cuenta coincide con los filtros seleccionados." : "No hay clientes con saldo abierto. Podés buscar un cliente para consultar su historial."} /></DataTableCell></DataTableRow> : null}
        </DataTableBody>
    </DataTable>
  );
}
