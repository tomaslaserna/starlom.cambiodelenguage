import Link from "next/link";
import {
  DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow, EmptyState,
} from "@/components/ui";
import { formatCurrency } from "@/lib/format";
import type { VendorOwnSaleRow } from "@/lib/vendor-profile";

function formatDeliveredOn(value: string) {
  return new Date(`${value}T12:00:00-03:00`).toLocaleDateString("es-AR");
}

export function VendorOwnSalesTable({ rows }: { rows: VendorOwnSaleRow[] }) {
  if (rows.length === 0) {
    return <EmptyState title="Todavía no hay ventas propias entregadas este mes" description="Cuando se entregue una venta de un cliente propio, aparecerá acá y avanzará en la Carrera de Ventas." />;
  }

  return (
    <DataTable minWidth="720px" tableLabel="Ventas propias del vendedor durante el mes">
      <DataTableHeader>
        <DataTableRow>
          <DataTableHead>Fecha</DataTableHead>
          <DataTableHead>Pedido</DataTableHead>
          <DataTableHead>Cliente</DataTableHead>
          <DataTableHead align="right">Total</DataTableHead>
          <DataTableHead align="right">Acción</DataTableHead>
        </DataTableRow>
      </DataTableHeader>
      <DataTableBody>
        {rows.map((row) => (
          <DataTableRow key={row.saleId}>
            <DataTableCell>{formatDeliveredOn(row.deliveredOn)}</DataTableCell>
            <DataTableCell><strong>{row.saleNumber || "Venta"}</strong></DataTableCell>
            <DataTableCell><Link className="font-semibold text-blue-700 hover:underline" href={`/customers/${row.clientId}`}>{row.clientName}</Link></DataTableCell>
            <DataTableCell align="right"><strong>{formatCurrency(row.grossTotal)}</strong></DataTableCell>
            <DataTableCell align="right"><Link className="text-sm font-bold text-blue-700 hover:underline" href={`/orders/${row.saleId}/edit`}>Ver pedido</Link></DataTableCell>
          </DataTableRow>
        ))}
      </DataTableBody>
    </DataTable>
  );
}
