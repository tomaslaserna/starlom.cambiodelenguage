"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow,
  EmptyState, Input, Select, StatusBadge,
} from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import type { VendorCommissionRow } from "@/lib/vendor-profile";

function whatsAppHref(phone: string) {
  const digits = phone.replace(/\D/g, "");
  return digits ? `https://wa.me/${digits.startsWith("54") ? digits : `54${digits}`}` : "";
}

export function VendorCommissionTable({ rows }: { rows: VendorCommissionRow[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("todos");
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("es");
    return rows.filter((row) => {
      const matchesQuery = !needle || `${row.clientName} ${row.saleNumber}`.toLocaleLowerCase("es").includes(needle);
      return matchesQuery && (status === "todos" || row.status === status);
    });
  }, [query, rows, status]);

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
        <Input aria-label="Filtrar por cliente o remito" onChange={(event) => setQuery(event.target.value)} placeholder="Filtrar por cliente o remito" value={query} />
        <Select aria-label="Filtrar por estado" onChange={(event) => setStatus(event.target.value)} value={status}>
          <option value="todos">Todos los estados</option>
          <option value="sin_cobrar">Sin cobrar</option>
          <option value="parcial">Cobro parcial</option>
          <option value="disponible">Disponible</option>
          <option value="ajustada">Ajustada</option>
          <option value="revertida">Revertida</option>
        </Select>
      </div>
      {filtered.length === 0 ? (
        <EmptyState title="No hay comisiones para mostrar" description="Probá otro filtro o registrá la entrega y el cobro de una venta." />
      ) : (
        <DataTable minWidth="1040px" tableLabel="Detalle de comisiones del vendedor">
          <DataTableHeader>
            <DataTableRow>
              <DataTableHead>Fecha</DataTableHead><DataTableHead>Cliente / remito</DataTableHead>
              <DataTableHead>Origen</DataTableHead><DataTableHead align="right">Ganancia base</DataTableHead>
              <DataTableHead align="right">Tasa</DataTableHead><DataTableHead align="right">Cobrable / total</DataTableHead>
              <DataTableHead>Estado</DataTableHead><DataTableHead>Acciones</DataTableHead>
            </DataTableRow>
          </DataTableHeader>
          <DataTableBody>
            {filtered.map((row) => {
              const whatsapp = whatsAppHref(row.clientPhone);
              return (
                <DataTableRow key={row.saleId}>
                  <DataTableCell>{new Date(row.deliveredAt).toLocaleDateString("es-AR")}</DataTableCell>
                  <DataTableCell><strong className="block">{row.clientName}</strong><span className="text-xs text-slate-500">{row.saleNumber || "Venta"}</span></DataTableCell>
                  <DataTableCell>{row.cycleType === "nuevo" ? "Cliente nuevo" : row.cycleType === "recuperado" ? "Recuperado" : "Continuidad"} · {row.purchaseNumber}ª</DataTableCell>
                  <DataTableCell align="right">{formatCurrency(row.profitBase)}</DataTableCell>
                  <DataTableCell align="right">{row.rate.toFixed(1)}%</DataTableCell>
                  <DataTableCell align="right"><strong>{formatCurrency(row.commissionAvailable)}</strong><span className="block text-xs text-slate-500">/ {formatCurrency(row.commissionTotal)}</span></DataTableCell>
                  <DataTableCell><StatusBadge tone={row.status === "disponible" ? "success" : row.status === "revertida" ? "danger" : row.status === "parcial" ? "warning" : "neutral"}>{row.status.replaceAll("_", " ")}</StatusBadge></DataTableCell>
                  <DataTableCell>
                    <div className="flex flex-wrap gap-2 text-xs font-semibold text-blue-700">
                      <Link href={`/customers/${row.clientId}`}>Ficha</Link>
                      <Link href={`/payments/accounts/${row.clientId}`}>Cuenta</Link>
                      <Link href={`/orders/${row.saleId}/edit`}>Pedido</Link>
                      {whatsapp ? <a href={whatsapp} rel="noreferrer" target="_blank">WhatsApp</a> : null}
                    </div>
                  </DataTableCell>
                </DataTableRow>
              );
            })}
          </DataTableBody>
        </DataTable>
      )}
    </div>
  );
}
