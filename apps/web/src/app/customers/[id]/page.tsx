import { ApiError } from "@/lib/api-response";
import { assertCustomerAccess, filterCustomerAccess } from "@/lib/customer-access";
import { customerReputations } from "@/lib/customer-reputation";
import { CustomerReputation } from "@/components/customer-reputation";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import {
  Card,
  CardContent,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  EmptyState,
  PageHeader,
  StatCard,
  StatusBadge,
} from "@/components/ui";
import { requireStaffSession } from "@/lib/auth";
import { getCustomer } from "@/lib/catalog-management";
import { listClientOptions } from "@/lib/catalog";
import { getCustomerPurchaseHistory } from "@/lib/customer-detail";
import { formatCurrency, formatDate } from "@/lib/format";
import { getCustomerDatabaseActivity, customerActivityStatus } from "@/lib/customer-database-stats";
import { CUSTOMER_COMMERCIAL_LABELS } from "@/lib/customer-rhythm";
import { listVendors } from "@/lib/imports";
import { listPriceLists } from "@/lib/pricing";
import { requirePagePermission } from "@/lib/page-auth";
import { CUSTOMERS_READ_PERMISSION, sessionAllows } from "@/lib/route-auth";
import { queryWithCompanyContext } from "@/lib/db";
import { CustomerRowActions } from "@/app/customers/customer-row-actions";
import { deleteCustomerAction, enableCustomerPortalAction, mergeCustomersAction, setCustomerPortalPasswordAction, updateCustomerAction } from "@/app/customers/actions";

type CustomerDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ portalEnabled?: string; invited?: string; portalError?: string; portalPasswordUpdated?: string }>;
  crmMode?: boolean;
};

function line(label: string, value: string) {
  return (
    <div className="grid grid-cols-[minmax(8rem,0.8fr)_1.2fr] gap-3 border-b border-[color:var(--border)]/60 py-2.5 last:border-b-0">
      <span className="erp-text-caption text-[color:var(--muted)]">{label}</span>
      <span className="erp-text-body-sm text-right font-semibold">{value || "-"}</span>
    </div>
  );
}

export default async function CustomerDetailPage({ params, searchParams, crmMode = false }: CustomerDetailPageProps) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [CUSTOMERS_READ_PERMISSION]);
  const { id } = await params;
  const portalStatus = await searchParams;
  await assertCustomerAccess(session, id).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 403) notFound();
    throw error;
  });

  const customer = await getCustomer(session.companyId, id).catch(() => null);
  if (!customer) notFound();
  const scores = await customerReputations(session.companyId, [id]);

  const [history, vendors, canDelete, allClients, priceLists, portalAccess, customerActivity] = await Promise.all([
    getCustomerPurchaseHistory(session.companyId, id),
    listVendors(session.companyId),
    sessionAllows(session, [{ resource: "clientes", action: "eliminar" }]),
    listClientOptions(session.companyId).then(rows => filterCustomerAccess(session, rows)),
    listPriceLists(session.companyId, true),
    queryWithCompanyContext<{ id: string; email: string; branch_count: number; branch_names: string }>(session.companyId, `SELECT a.id::text, a.email, COUNT(all_m.id)::int branch_count, STRING_AGG(DISTINCT c.display_name, ', ' ORDER BY c.display_name) branch_names FROM customer_portal_accounts a JOIN customer_portal_memberships current_m ON current_m.portal_account_id=a.id AND current_m.empresa_id=a.empresa_id LEFT JOIN customer_portal_memberships all_m ON all_m.portal_account_id=a.id AND all_m.empresa_id=a.empresa_id LEFT JOIN clients c ON c.id=all_m.client_id AND c.empresa_id=all_m.empresa_id WHERE a.empresa_id=$1 AND current_m.client_id=$2::uuid AND a.active=TRUE GROUP BY a.id,a.email ORDER BY a.email`, [session.companyId, id], { cache: false }),
    getCustomerDatabaseActivity(session.companyId, [id]),
  ]);
  const activity = customerActivity.byId[id];
  const priceListNames = priceLists.filter((list) => list.active).map((list) => list.name);

  return (
    <ModulePage active={crmMode ? "crm" : "database"} description="Ficha del cliente." session={session} title={customer.name || "Cliente"}>
      <div className="grid gap-5">
        <div className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--panel)] p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
          <PageHeader
            description={`${customer.taxIdType || "ID"} ${customer.taxId || "-"}`}
            title={customer.name || "Sin nombre"}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Link className="erp-text-body-sm text-[color:var(--accent)] hover:underline" href={crmMode ? "/crm/clientes" : `/customers?portfolio=${customer.portfolio}`}>
              ← Volver a Clientes
            </Link>
            <CustomerRowActions
              allClients={allClients}
              canDelete={canDelete}
              customer={{
                id: customer.id,
                name: customer.name,
                businessName: customer.businessName,
                taxIdType: customer.taxIdType,
                taxId: customer.taxId,
                vatCondition: customer.vatCondition,
                phone: customer.phone,
                address: customer.address,
                city: customer.city,
                province: customer.province,
                priceList: customer.priceList,
                portfolio: customer.portfolio,
                status: customer.status,
                seller: customer.seller,
                assignedSeller: customer.assignedSeller,
                observation: customer.observation,
                salesCount: history.summary.count,
                businessSegment: customer.businessSegment,
                suggestedBusinessSegment: customer.suggestedBusinessSegment,
                receiptType: customer.receiptType,
              }}
              deleteAction={deleteCustomerAction}
              mergeAction={mergeCustomersAction}
              priceLists={priceListNames}
              updateAction={updateCustomerAction}
              vendors={vendors}
            />
          </div>
          </div>
          <div className="mt-4 border-t border-[color:var(--border)] pt-4">
            <CustomerReputation value={scores[id]} featured />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total comprado" value={formatCurrency(history.summary.totalAmount)} />
          <StatCard label="Compras" value={String(history.summary.count)} />
          <StatCard label="Última compra" value={history.summary.lastPurchase ?? "-"} />
          <StatCard
            detail={history.summary.expectedNext ? `próxima ~ ${history.summary.expectedNext}` : undefined}
            label="Ritmo (días)"
            value={history.summary.averageDays > 0 ? String(history.summary.averageDays) : "-"}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <div className="border-b border-[color:var(--border)] bg-[color:var(--background)] px-4 py-3"><h2 className="erp-text-body-sm font-black">Contacto</h2></div>
            <CardContent className="pt-2">
              {line("Teléfono", customer.phone)}
              {line("Dirección", customer.address)}
              {line("Localidad", customer.city)}
              {line("Provincia", customer.province)}
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <div className="border-b border-[color:var(--border)] bg-[color:var(--background)] px-4 py-3"><h2 className="erp-text-body-sm font-black">Datos fiscales</h2></div>
            <CardContent className="pt-2">
              {line("Código cliente", customer.code)}
              {line("Razón social", customer.businessName)}
              {line("Tipo ID", customer.taxIdType)}
              {line("CUIT/DNI", customer.taxId)}
              {line("Cond. IVA", customer.vatCondition)}
              {line("Comprobante asociado", customer.receiptType)}
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <div className="border-b border-[color:var(--border)] bg-[color:var(--background)] px-4 py-3"><h2 className="erp-text-body-sm font-black">Configuración comercial</h2></div>
            <CardContent className="pt-2">
              {line("Lista de precios", customer.priceList)}
              {line("Cartera", customer.portfolio === "minorista" ? "Minoristas" : "Mayoristas")}
              {line("Actividad automática", !activity || activity.state === "sin_historial" ? "Sin ritmo suficiente" : customerActivityStatus(activity.state) === "activo" ? "Activo" : "Inactivo")}
              {line("Estado comercial automático", activity ? CUSTOMER_COMMERCIAL_LABELS[activity.state] : "Sin datos")}
              {activity ? line("Última compra entregada", formatDate(activity.lastPurchase, "Sin compras")) : null}
              {activity?.averageDays != null ? line("Ritmo de compra", `Cada ${activity.averageDays} días`) : null}
              {activity?.delayDays != null ? line("Atraso de recompra", `${Math.max(0, activity.delayDays)} días`) : null}
              {line("Vendedor propio", customer.seller)}
              {line("Vendedor a cargo", customer.assignedSeller)}
              {line("Rubro", customer.businessSegment || (customer.suggestedBusinessSegment ? `${customer.suggestedBusinessSegment} (sugerido)` : ""))}
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <div className="border-b border-[color:var(--border)] bg-[color:var(--background)] px-4 py-3"><h2 className="erp-text-body-sm font-black">Notas</h2></div>
            <CardContent className="pt-4">
              <p className="erp-text-body-sm leading-relaxed text-[color:var(--muted)]">{customer.observation || "Sin notas registradas."}</p>
            </CardContent>
          </Card>
        </div>

        <Card className="overflow-hidden">
          <div className="border-b border-[color:var(--border)] p-4"><h2 className="erp-text-body-sm font-black">Portal del cliente</h2><p className="mt-1 text-sm text-[color:var(--muted)]">Habilitá un correo para consultar pedidos, pagos, repetir compras y administrar avisos. El mismo correo puede vincularse con varias sucursales.</p></div>
          <CardContent className="pt-4">{portalStatus?.portalEnabled === "1" ? <p className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-700">Acceso habilitado correctamente.{portalStatus.invited === "1" ? " Enviamos la invitación por correo." : " El correo ya tenía usuario y quedó vinculado a este cliente."}</p> : null}{portalStatus?.portalPasswordUpdated === "1" ? <p className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-700">Contraseña actualizada correctamente.</p> : null}{portalStatus?.portalError ? <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">No pudimos completar la operación: {portalStatus.portalError}</p> : null}{portalAccess.rows.length ? <div className="mb-5 grid gap-3">{portalAccess.rows.map((access) => <form action={setCustomerPortalPasswordAction} className="flex flex-wrap items-end gap-3 rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-3" key={access.id}><input name="clientId" type="hidden" value={customer.id} /><input name="accountId" type="hidden" value={access.id} /><label className="grid min-w-56 flex-1 gap-1 text-sm font-bold">Acceso vinculado<span className="font-medium text-[color:var(--muted)]">{access.email}</span><small className="font-medium text-[color:var(--muted)]">{access.branch_count} sucursales vinculadas: {access.branch_names}</small></label><label className="grid min-w-56 flex-1 gap-1 text-sm font-bold">Asignar nueva contraseña<input autoComplete="new-password" className="min-h-11 rounded-xl border border-[color:var(--border)] bg-white px-3" minLength={8} name="password" placeholder="Mínimo 8 caracteres" required type="password" /></label><button className="min-h-11 rounded-xl border border-[color:var(--accent)] px-4 font-bold text-[color:var(--accent)]" type="submit">Cambiar contraseña</button></form>)}</div> : <p className="mb-4 text-sm text-[color:var(--muted)]">Este cliente todavía no tiene accesos vinculados.</p>}<form action={enableCustomerPortalAction} className="flex flex-wrap items-end gap-3"><input name="clientId" type="hidden" value={customer.id} /><label className="grid min-w-64 flex-1 gap-2 text-sm font-bold">Correo autorizado<input className="min-h-11 rounded-xl border border-[color:var(--border)] px-3" name="email" placeholder="cliente@empresa.com" required type="email" /></label><button className="min-h-11 rounded-xl bg-[color:var(--accent)] px-5 font-bold text-white" type="submit">Habilitar y enviar acceso</button></form></CardContent>
        </Card>

        <Card className="overflow-hidden">
          <div className="border-b border-[color:var(--border)] p-4">
            <h2 className="erp-text-body-sm font-black">Historial de compras</h2>
          </div>
          <DataTable caption="Historial de compras del cliente" minWidth="640px" tableLabel="Compras">
            <DataTableHeader>
              <DataTableRow className="hover:bg-transparent">
                <DataTableHead>Comprobante</DataTableHead>
                <DataTableHead>Fecha</DataTableHead>
                <DataTableHead>Monto</DataTableHead>
                <DataTableHead>Estado pedido</DataTableHead>
                <DataTableHead>Cobro</DataTableHead>
              </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
              {history.orders.length === 0 ? (
                <DataTableRow className="hover:bg-transparent">
                  <DataTableCell colSpan={5}>
                    <EmptyState description="Este cliente todavía no tiene compras." title="Sin compras registradas" />
                  </DataTableCell>
                </DataTableRow>
              ) : (
                history.orders.map((order) => (
                  <DataTableRow key={order.id}>
                    <DataTableCell className="font-mono text-xs">{order.number || "-"}</DataTableCell>
                    <DataTableCell className="whitespace-nowrap">{order.date ?? "-"}</DataTableCell>
                    <DataTableCell>{formatCurrency(order.amount)}</DataTableCell>
                    <DataTableCell><StatusBadge tone="neutral">{order.orderStatus || "-"}</StatusBadge></DataTableCell>
                    <DataTableCell>{order.collectionStatus}</DataTableCell>
                  </DataTableRow>
                ))
              )}
            </DataTableBody>
          </DataTable>
        </Card>
      </div>
    </ModulePage>
  );
}
