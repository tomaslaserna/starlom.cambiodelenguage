import { ModulePage } from "@/components/module-page";
import { PaginationLinks } from "@/components/pagination-links";
import {
  AppIcon,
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
  PageHeader,
  SearchInput,
  Select,
  StatusBadge,
  TableHoverActionMenu,
  Toolbar,
  tableActionItemClass,
  type StatusBadgeTone,
} from "@/components/ui";
import { formatDate } from "@/lib/format";
import { ORDER_STATUS_OPTIONS, orderStatusLabel } from "@/lib/order-status";
import { listOrders } from "@/lib/orders";
import { formatSaleCommercialCode } from "@/lib/sale-commercial-code";
import { desiredDocumentLabel, saleOrderDocument } from "@/lib/receipt-types";
import { requireStaffSession } from "@/lib/auth";
import { requirePagePermission } from "@/lib/page-auth";
import { ORDERS_CREATE_PERMISSION, ORDERS_READ_PERMISSION, sessionAllows } from "@/lib/route-auth";
import { updateOrderStatusAction } from "@/app/orders/actions";
import { DeliveryConfirmation } from "@/app/orders/delivery-confirmation";

type OrdersPageProps = {
  searchParams: Promise<{
    q?: string;
    status?: string;
    page?: string;
    error?: string;
    message?: string;
  }>;
};

const orderStates = [
  { value: "", label: "Todos los estados" },
  ...ORDER_STATUS_OPTIONS,
];

function orderStatusTone(value: string): StatusBadgeTone {
  if (value === "entregado") return "success";
  if (value === "confirmado") return "warning";
  if (value === "cancelado") return "danger";
  return "neutral";
}

export default async function OrdersPage({ searchParams }: OrdersPageProps) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [ORDERS_READ_PERMISSION]);
  const params = await searchParams;
  const [result, canEditOrders, canCreateOrders] = await Promise.all([
    listOrders({
      companyId: session.companyId,
      query: params.q,
      status: params.status,
      page: params.page,
      pageSize: "25",
    }),
    sessionAllows(session, [{ resource: "pedidos", action: "editar" }]),
    sessionAllows(session, [ORDERS_CREATE_PERMISSION]),
  ]);

  return (
    <ModulePage
      active="orders"
      description="Pedidos cargados, entregados o cancelados."
      session={session}
      title="Pedidos"
    >
      <div className="grid gap-5">
        <PageHeader
          actions={canCreateOrders ? (
            <ButtonLink href="/orders/new" leadingIcon={<AppIcon name="cart" />}>
              Cargar pedido
            </ButtonLink>
          ) : null}
          description="Carga una operación nueva o revisa el registro completo desde un único módulo."
          eyebrow="Módulo unificado"
          title="Gestión de pedidos"
        />

        <nav aria-label="Vistas de pedidos" className="flex flex-wrap gap-2">
          <ButtonLink href="/orders" size="sm" variant={!result.meta.status ? "primary" : "secondary"}>
            Registro
          </ButtonLink>
          <ButtonLink href="/orders/requests" size="sm" variant="secondary">Solicitudes</ButtonLink>
          <ButtonLink href="/orders?status=cargado" size="sm" variant={result.meta.status === "cargado" ? "primary" : "secondary"}>
            Pendientes
          </ButtonLink>
          <ButtonLink href="/orders?status=entregado" size="sm" variant={result.meta.status === "entregado" ? "primary" : "secondary"}>
            Entregados
          </ButtonLink>
        </nav>

        {params.error ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[color:var(--danger)] bg-[color:var(--danger-subtle)] px-4 py-3 text-sm font-semibold text-[color:var(--danger)]"
            role="alert"
          >
            <span>{params.message ?? "No se pudo actualizar el estado del pedido."}</span>
            {params.message?.startsWith("Stock insuficiente") ? (
              <ButtonLink href="/stock" size="sm" variant="secondary">
                Revisar stock
              </ButtonLink>
            ) : null}
          </div>
        ) : null}

        <Toolbar ariaLabel="Filtros de pedidos">
          <form
            action="/orders"
            className="grid w-full gap-4 lg:grid-cols-[minmax(320px,1fr)_260px_144px_144px] lg:items-end"
          >
            <Field htmlFor="orders-query" label="Buscar">
              <SearchInput
                defaultValue={result.meta.query}
                id="orders-query"
                key={`orders-query-${result.meta.query}`}
                name="q"
                placeholder="Cliente, CUIT o vendedor"
                type="search"
              />
            </Field>
            <Field htmlFor="orders-status" label="Estado">
              <Select
                defaultValue={result.meta.status}
                id="orders-status"
                key={`orders-status-${result.meta.status || "all"}`}
                name="status"
              >
                {orderStates.map((state) => (
                  <option key={state.value} value={state.value}>
                    {state.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button className="w-full min-w-28 font-extrabold" leadingIcon={<AppIcon name="filter" />} type="submit">
              Filtrar
            </Button>
            <ButtonLink
              className="w-full min-w-28 font-extrabold"
              href="/orders"
              leadingIcon={<AppIcon name="refresh" />}
              variant="outline"
            >
              Limpiar
            </ButtonLink>
          </form>
        </Toolbar>

        <Card className="overflow-hidden">
          <DataTable
            caption="Listado de pedidos filtrados"
            className="rounded-none border-0 shadow-none"
            minWidth="960px"
            mobileCards
            tableLabel="Pedidos"
            tableProps={{ className: "table-fixed" }}
          >
            <DataTableHeader>
              <DataTableRow className="hover:bg-transparent">
                <DataTableHead className="w-[11%] px-2">Pedido</DataTableHead>
                <DataTableHead className="w-[27%] px-2">Cliente</DataTableHead>
                <DataTableHead className="w-[14%] px-2">Vendedor</DataTableHead>
                <DataTableHead className="w-[12%] px-2">Fecha</DataTableHead>
                <DataTableHead className="w-[14%] px-2">Estado</DataTableHead>
                <DataTableHead align="center" className="w-[10%] px-2">Opciones</DataTableHead>
              </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
              {result.data.length === 0 ? (
                <DataTableRow className="hover:bg-transparent">
                  <DataTableCell colSpan={6} data-mobile-empty>
                    <EmptyState
                      description="Ajusta la busqueda o limpia los filtros para volver al listado completo."
                      title="No hay pedidos para los filtros actuales"
                    />
                  </DataTableCell>
                </DataTableRow>
              ) : (
                result.data.map((order) => {
                  const orderNumberLabel = formatSaleCommercialCode({
                    commercialNumber: order.commercialNumber,
                    saleNumber: order.saleNumber,
                    deliveryNumber: order.deliveryNumber,
                    legacyRemittanceNumber: order.receiptNumber,
                  });
                  const isOpenOrder = order.orderStatus === "cargado" || order.orderStatus === "confirmado";
                  const desiredDocument = saleOrderDocument(order.desiredDocument);
                  const requiresInvoice = desiredDocument === "factura_a" || desiredDocument === "factura_b";
                  const fiscalApproved = order.fiscalStatus === "aprobado";

                  return (
                    <DataTableRow key={order.id}>
                      <DataTableCell className="px-2 py-2" data-label="Pedido" data-mobile-primary>
                        <div className="inline-flex max-w-full truncate rounded-full bg-[#e8f0ff] px-2.5 py-1 font-mono text-xs font-black text-[#1d4ed8]">
                          #{orderNumberLabel}
                        </div>
                      </DataTableCell>
                      <DataTableCell className="px-2 py-2" data-label="Cliente">
                        <div className="truncate font-medium">{order.customerName || "Sin cliente"}</div>
                        <div className="mt-1 truncate font-mono text-xs text-[color:var(--muted)]">
                          {order.customerDocument || "-"}
                        </div>
                      </DataTableCell>
                      <DataTableCell className="truncate px-2 py-2" data-label="Vendedor">{order.seller || "-"}</DataTableCell>
                      <DataTableCell className="whitespace-nowrap px-2 py-2 text-xs" data-label="Fecha">{formatDate(order.date)}</DataTableCell>
                      <DataTableCell className="px-2 py-2" data-label="Estado">
                        <StatusBadge tone={orderStatusTone(order.orderStatus)}>
                          {orderStatusLabel(order.orderStatus)}
                        </StatusBadge>
                      </DataTableCell>
                      <DataTableCell align="center" className="px-2 py-2" data-label="Opciones" data-mobile-actions>
                        <div className="flex justify-center">
                        <TableHoverActionMenu label={`Opciones del pedido ${orderNumberLabel}`}>
                          {isOpenOrder && canEditOrders ? (
                            <>
                              <DeliveryConfirmation
                                amount={order.amount}
                                customer={order.customerName || "Sin cliente"}
                                documentLabel={desiredDocument ? desiredDocumentLabel(desiredDocument) : "Sin configurar"}
                                estimatedDate={order.date}
                                id={order.id}
                                issuesInvoice={requiresInvoice}
                                itemCount={order.itemCount}
                                operator={session.username}
                                orderLabel={orderNumberLabel}
                                priority={order.priority}
                              />
                              <form action={updateOrderStatusAction}>
                                <input name="id" type="hidden" value={order.id} />
                                <input name="status" type="hidden" value="cancelado" />
                                <button
                                  aria-label={`Cancelar pedido ${orderNumberLabel}`}
                                  className={`${tableActionItemClass} text-[color:var(--danger)] hover:bg-[color:var(--danger-subtle)] hover:text-[color:var(--danger)]`}
                                  suppressHydrationWarning
                                  type="submit"
                                >
                                  Cancelar
                                </button>
                              </form>
                              <a
                                aria-label={`Modificar pedido ${orderNumberLabel}`}
                                className={tableActionItemClass}
                                href={`/orders/${order.id}/edit`}
                              >
                                Modificar
                              </a>
                            </>
                          ) : null}
                          <a
                            aria-label={`Remito sin precios del pedido ${orderNumberLabel}`}
                            className={tableActionItemClass}
                            href={`/api/pdfs/orders/${order.id}/remito`}
                            rel="noreferrer"
                            target="_blank"
                          >
                            Remito sin precios
                          </a>
                          {!requiresInvoice ? (
                            <a
                              aria-label={`Remito con precios del pedido ${orderNumberLabel}`}
                              className={tableActionItemClass}
                              href={`/api/pdfs/orders/${order.id}/remito?precios=si`}
                              rel="noreferrer"
                              target="_blank"
                            >
                              Remito con precios
                            </a>
                          ) : null}
                          {requiresInvoice && fiscalApproved ? (
                            <a
                              aria-label={`Factura fiscal del pedido ${orderNumberLabel}`}
                              className={`${tableActionItemClass} gap-2`}
                              href={`/api/pdfs/orders/${order.id}/document`}
                              rel="noreferrer"
                              target="_blank"
                            >
                              <AppIcon className="h-4 w-4" name="download" />
                              Factura
                            </a>
                          ) : requiresInvoice && order.orderStatus === "entregado" ? (
                            <a className={`${tableActionItemClass} gap-2`} href="/billing">
                              <AppIcon className="h-4 w-4" name="clock" />
                              Factura pendiente en Fiscal
                            </a>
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
            basePath="/orders"
            extraParams={{
              status: result.meta.status,
            }}
            page={result.meta.page}
            query={result.meta.query}
            totalPages={result.meta.totalPages}
          />
        </Card>
      </div>
    </ModulePage>
  );
}
