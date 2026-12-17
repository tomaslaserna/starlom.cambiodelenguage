import { ModulePage } from "@/components/module-page";
import { CustomerReputation } from "@/components/customer-reputation";
import { customerReputations } from "@/lib/customer-reputation";
import { MetricIcon } from "@/components/metric-icon";
import { PaginationLinks } from "@/components/pagination-links";
import {
  Button,
  ButtonLink,
  Card,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  EmptyState,
  Field,
  Input,
  PageHeader,
  StatCard,
  TableHoverActionMenu,
  Toolbar,
  tableActionItemClass,
} from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/format";
import { listOrders } from "@/lib/orders";
import { formatSaleCommercialCode } from "@/lib/sale-commercial-code";
import { getSalesSummary } from "@/lib/sales-admin";
import { getPendingDeliveryTotal } from "@/lib/sales-pending-delivery";
import { currentMonth } from "@/lib/month-range";
import { requireStaffSession } from "@/lib/auth";
import { requirePagePermission } from "@/lib/page-auth";
import {
  SALES_OPERATE_PERMISSION,
  SALES_READ_PERMISSION,
  sessionAllows,
  sessionCanDeleteOperationalRecords,
} from "@/lib/route-auth";
import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import { deleteSaleAction, requestFiscalNoteAction } from "@/app/sales/actions";
import { saleOrderDocument } from "@/lib/receipt-types";

type SalesPageProps = {
  searchParams: Promise<{ q?: string; page?: string; month?: string; error?: string; message?: string }>;
};

export default async function SalesPage({ searchParams }: SalesPageProps) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [SALES_READ_PERMISSION]);
  const params = await searchParams;
  const selectedMonth = /^\d{4}-\d{2}$/.test(params.month ?? "") ? params.month as string : currentMonth();
  const [summary, pendingDeliveryTotal, sales, canDeleteRecords, canOperateSales] = await Promise.all([
    getSalesSummary(session.companyId, selectedMonth),
    getPendingDeliveryTotal(session.companyId),
    listOrders({
      companyId: session.companyId,
      query: params.q,
      status: "entregado",
      month: selectedMonth,
      page: params.page,
      pageSize: "25",
    }),
    sessionCanDeleteOperationalRecords(session),
    sessionAllows(session, [SALES_OPERATE_PERMISSION]),
  ]);
  const scores = await customerReputations(session.companyId, sales.data.flatMap(sale => sale.customerId ? [sale.customerId] : []));

  return (
    <ModulePage
      active="sales"
      description="Registro de pedidos entregados que ya cuentan como venta."
      session={session}
      title="Ventas"
    >
      <div className="grid gap-5">
        <PageHeader
          description="Listado de ventas entregadas, con su cliente, vendedor, fecha y monto."
          moduleIntro
          title="Registro de ventas"
        />

        {params.error ? (
          <div
            className="rounded-lg border border-[color:var(--danger)] bg-[color:var(--danger-subtle)] px-4 py-3 text-sm font-semibold text-[color:var(--danger)]"
            role="alert"
          >
            {params.message ?? "No se pudo borrar la venta."}
          </div>
        ) : null}
        {params.message && !params.error ? (
          <div
            className="rounded-lg border border-[color:var(--success)] bg-[color:var(--success-subtle)] px-4 py-3 text-sm font-semibold text-[color:var(--success)]"
            role="status"
          >
            {params.message}
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-4">
          <StatCard icon={<MetricIcon name="document" />} label="Comprobantes" tone="accent" value={summary.totalInvoices} />
          <StatCard icon={<MetricIcon name="sales" />} label="Monto vendido" tone="success" value={formatCurrency(summary.totalAmount)} />
          <StatCard icon={<MetricIcon name="receipt" />} label="Facturado" tone="info" value={formatCurrency(summary.invoiced)} />
          <StatCard icon={<MetricIcon name="wallet" />} label="Pendiente de entrega" tone="warning" value={formatCurrency(pendingDeliveryTotal)} />
        </div>

        <Toolbar ariaLabel="Buscar ventas">
          <form action="/sales" className="grid w-full gap-3 lg:grid-cols-[minmax(190px,1fr)_170px_auto_auto] lg:items-end">
            <Field htmlFor="sales-query" label="Buscar">
              <Input
                defaultValue={sales.meta.query}
                id="sales-query"
                key={`sales-query-${sales.meta.query}`}
                name="q"
                placeholder="Cliente, CUIT o vendedor"
                type="search"
              />
            </Field>
            <Field htmlFor="sales-month" label="Mes">
              <Input
                defaultValue={selectedMonth}
                id="sales-month"
                name="month"
                type="month"
              />
            </Field>
            <Button className="lg:mb-0" type="submit">
              Filtrar
            </Button>
            <ButtonLink href="/sales" variant="secondary">
              Limpiar
            </ButtonLink>
          </form>
        </Toolbar>

        <Card className="overflow-hidden">
          <DataTable
            caption="Listado de ventas entregadas"
            className="rounded-none border-0 shadow-none"
            minWidth="1140px"
            tableLabel="Ventas"
            tableProps={{ className: "table-fixed" }}
          >
            <DataTableHeader>
              <DataTableRow className="hover:bg-transparent">
                <DataTableHead className="w-[8%] px-2">Venta</DataTableHead>
                <DataTableHead align="center" className="w-24 px-1">Reputación</DataTableHead>
                <DataTableHead className="px-2">Cliente</DataTableHead>
                <DataTableHead className="w-[16%] px-2">Vendedor</DataTableHead>
                <DataTableHead className="w-[13%] px-2">Fecha</DataTableHead>
                <DataTableHead className="w-[15%] px-2">Monto neto de ajustes</DataTableHead>
                <DataTableHead align="center" className="w-[10%] px-2">Opciones</DataTableHead>
              </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
              {sales.data.length === 0 ? (
                <DataTableRow className="hover:bg-transparent">
                  <DataTableCell colSpan={7}>
                    <EmptyState
                      description="Ajusta la busqueda para volver al listado completo de ventas entregadas."
                      title="No hay ventas entregadas para los filtros actuales"
                    />
                  </DataTableCell>
                </DataTableRow>
              ) : (
                sales.data.map((sale) => {
                  const requiresInvoice = ["factura_a", "factura_b"].includes(saleOrderDocument(sale.desiredDocument) ?? "");
                  const hasInvoice = sale.fiscalStatus === "aprobado";
                  const saleNumberLabel = formatSaleCommercialCode({
                    commercialNumber: sale.commercialNumber,
                    saleNumber: sale.saleNumber,
                    deliveryNumber: sale.deliveryNumber,
                    legacyRemittanceNumber: sale.receiptNumber,
                  });
                  return (
                    <DataTableRow key={sale.id}>
                      <DataTableCell className="px-2 py-2">
                        <div className="truncate font-mono text-xs font-black">#{saleNumberLabel}</div>
                      </DataTableCell>
                      <DataTableCell className="whitespace-nowrap px-1 py-2 text-center">
                        {sale.customerId ? <CustomerReputation value={scores[sale.customerId]} compact /> : "—"}
                      </DataTableCell>
                      <DataTableCell className="px-2 py-2">
                        <div className="truncate font-medium">{sale.customerName || "Sin cliente"}</div>
                        <div className="mt-1 truncate font-mono text-xs text-[color:var(--muted)]">
                          {sale.customerDocument || "-"}
                        </div>
                      </DataTableCell>
                      <DataTableCell className="truncate px-2 py-2">{sale.seller || "-"}</DataTableCell>
                      <DataTableCell className="whitespace-nowrap px-2 py-2 text-xs">{formatDate(sale.date)}</DataTableCell>
                      <DataTableCell className="whitespace-nowrap px-2 py-2 text-xs font-semibold">
                        <div>{formatCurrency(sale.adjustedAmount)}</div>
                        {sale.creditNoteAmount || sale.debitNoteAmount ? (
                          <div className="mt-1 text-[11px] font-medium text-[color:var(--muted)]">
                            Original {formatCurrency(sale.amount)}
                            {sale.creditNoteAmount ? ` · NC -${formatCurrency(sale.creditNoteAmount)}` : ""}
                            {sale.debitNoteAmount ? ` · ND +${formatCurrency(sale.debitNoteAmount)}` : ""}
                          </div>
                        ) : null}
                      </DataTableCell>
                      <DataTableCell align="center" className="px-2 py-2">
                        <div className="flex justify-center">
                          <TableHoverActionMenu label={`Opciones de la venta ${saleNumberLabel}`}>
                            <a className={`${tableActionItemClass} font-black text-[color:var(--accent)]`} href={`/sales/${sale.id}`}>
                              Ver ficha del pedido
                            </a>
                            <div className="px-2.5 pb-1 pt-0.5 text-left text-[10px] font-black uppercase tracking-[0.08em] text-[color:var(--muted)]">
                              Comprobantes asociados
                            </div>
                          {!requiresInvoice && !hasInvoice ? sale.deliveryNumber ? (
                              <a
                                aria-label={`Remito con precios de la venta ${saleNumberLabel}`}
                                className={tableActionItemClass}
                                href={`/api/pdfs/orders/${sale.id}/remito?precios=si`}
                                rel="noreferrer"
                                target="_blank"
                              >
                                Remito con precios #{String(sale.deliveryNumber).padStart(4, "0")}
                              </a>
                          ) : (
                            <span className={`${tableActionItemClass} cursor-default text-[color:var(--muted)] hover:bg-transparent hover:text-[color:var(--muted)]`}>Sin remito</span>
                          ) : null}
                          {hasInvoice ? (
                            <a className={tableActionItemClass} href={`/api/pdfs/orders/${sale.id}/document`} rel="noreferrer" target="_blank">Factura</a>
                          ) : requiresInvoice ? (
                            <a className={tableActionItemClass} href="/billing">Factura pendiente en Fiscal</a>
                          ) : null}
                          {sale.associatedDocuments.map((document) => document.fiscal ? (
                            <a key={document.id} className={tableActionItemClass} href={`/api/pdfs/fiscal/notes/${document.id}`} rel="noreferrer" target="_blank">
                              {document.className} #{String(document.receiptNumber).padStart(8, "0")}
                            </a>
                          ) : (
                            <div key={document.id}>
                              <a className={tableActionItemClass} href={`/api/pdfs/sales/notes/${document.id}`} rel="noreferrer" target="_blank">
                                {document.className} interna #{String(document.receiptNumber).padStart(8, "0")}
                              </a>
                              {canOperateSales && sale.fiscalStatus === "aprobado" && !document.hasFiscalDocument && !document.hasPendingFiscalRequest ? (
                                <form action={requestFiscalNoteAction}>
                                  <input name="saleId" type="hidden" value={sale.id} />
                                  <input name="documentId" type="hidden" value={document.id} />
                                  <button className={`${tableActionItemClass} w-full pl-5 text-[color:var(--brand)]`} type="submit">
                                    Solicitar admision fiscal
                                  </button>
                                </form>
                              ) : document.hasPendingFiscalRequest ? (
                                <span className={`${tableActionItemClass} cursor-default pl-5 text-[color:var(--muted)] hover:bg-transparent hover:text-[color:var(--muted)]`}>
                                  Admision fiscal solicitada
                                </span>
                              ) : null}
                            </div>
                          ))}
                          {canOperateSales ? (
                            <>
                              <div className="mt-1 border-t border-[#dbe7f8] px-2.5 pb-1 pt-2 text-left text-[10px] font-black uppercase tracking-[0.08em] text-[color:var(--muted)]">
                                Operaciones
                              </div>
                              <a className={tableActionItemClass} href={`/orders/new?tipo=nota_credito&venta=${sale.id}`}>Registrar devolucion</a>
                              <a className={tableActionItemClass} href={`/orders/new?tipo=nota_debito&venta=${sale.id}`}>Registrar agregado</a>
                            </>
                          ) : null}
                          {canDeleteRecords ? (
                            <form action={deleteSaleAction}>
                              <input name="id" type="hidden" value={sale.id} />
                              <ConfirmDeleteButton
                                aria-label={`Borrar venta ${saleNumberLabel}`}
                                className="mt-1 w-full"
                                confirmation={`¿Borrar definitivamente la venta #${saleNumberLabel}? Esta acción también elimina sus movimientos relacionados.`}
                                size="sm"
                              />
                            </form>
                          ) : null}
                          </TableHoverActionMenu>
                        </div>
                      </DataTableCell>
                    </DataTableRow>
                  );
                })
              )}
            </DataTableBody>
          </DataTable>
          <PaginationLinks
            basePath="/sales"
            page={sales.meta.page}
            query={sales.meta.query}
            totalPages={sales.meta.totalPages}
          />
        </Card>
      </div>
    </ModulePage>
  );
}
