import { customerAccessIds } from "@/lib/customer-access";
import Link from "next/link";
import { CustomerReputation } from "@/components/customer-reputation";
import { customerReputations } from "@/lib/customer-reputation";
import { ModulePage } from "@/components/module-page";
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
  Select,
  StatCard,
  StatusBadge,
  Textarea,
  Toolbar,
  type StatusBadgeTone,
} from "@/components/ui";
import { createCustomerAction } from "@/app/customers/actions";
import { listCustomers } from "@/lib/catalog";
import {
  CUSTOMER_RECEIPT_OPTIONS,
} from "@/lib/catalog-management";
import { CUSTOMER_BUSINESS_SEGMENTS, CUSTOMER_PORTFOLIOS, normalizeCustomerPortfolio } from "@/lib/customer-segments";
import { fastOr } from "@/lib/fast-data";
import { FISCAL_CONDITION_OPTIONS } from "@/lib/fiscal-conditions";
import { formatDate, formatNumber } from "@/lib/format";
import { listPriceLists } from "@/lib/pricing";
import { requireStaffSession } from "@/lib/auth";
import { requirePagePermission } from "@/lib/page-auth";
import { CUSTOMERS_READ_PERMISSION, sessionAllows } from "@/lib/route-auth";
import { getNavigationAuthorization } from "@/lib/navigation";
import { getCustomerDatabaseActivity, filterCustomerActivity, normalizeCustomerFilters, customerActivityStatus, customerStatusCounts, CUSTOMER_ACTIVITY_LABELS } from "@/lib/customer-database-stats";

type CustomersPageProps = {
  searchParams: Promise<{
    q?: string;
    page?: string;
    created?: string;
    new?: string;
    segment?: string;
    portfolio?: string;
    status?: string;
    commercial?: string;
    habitual?: string;
  }>;
  crmMode?: boolean;
};

function customerStatusTone(status: keyof typeof CUSTOMER_ACTIVITY_LABELS): StatusBadgeTone {
  return status === "activo" ? "success" : status === "riesgo" ? "warning" : "danger";
}

export default async function CustomersPage({ searchParams, crmMode = false }: CustomersPageProps) {
  const session = await requireStaffSession();
  const accessIds = await customerAccessIds(session);
  await requirePagePermission(session, [CUSTOMERS_READ_PERMISSION]);
  const navigationAuthorization = await fastOr(
    getNavigationAuthorization(session),
    { allowedPermissionKeys: new Set<string>() },
    60,
  );

  const params = await searchParams;
  const portfolio = normalizeCustomerPortfolio(params.portfolio) ?? "mayorista";
  const basePath = crmMode ? "/crm/clientes/nuevo" : "/customers";
  const legacyState = normalizeCustomerFilters(undefined, params.commercial).commercial;
  const habitual = params.habitual === "1";
  const filters = normalizeCustomerFilters(habitual ? "activo" : params.status ?? (legacyState ? customerActivityStatus(legacyState) : undefined));
  const [priceLists, canCreateCustomers, scopedActivity] = await Promise.all([
    listPriceLists(session.companyId, true),
    sessionAllows(session, [{ resource: "clientes", action: "crear" }]),
    getCustomerDatabaseActivity(session.companyId, accessIds, undefined, { query: params.q, businessSegment: params.segment, portfolio }),
  ]);
  const customerActivity = filterCustomerActivity(scopedActivity, filters.status, undefined, habitual);
  // Resolve the complete visible selection before SQL pagination, including an empty selection.
  const result = await listCustomers({
    companyId: session.companyId,
    customerIds: Object.keys(customerActivity.byId),
    portfolio,
    query: params.q,
    page: params.page,
    pageSize: "25",
    businessSegment: params.segment,
  });
  const hasFilters = Boolean(result.meta.query || params.segment || filters.status || habitual);
  const activePriceLists = priceLists.filter((list) => list.active);
  // Keep all category totals visible while selecting a status.
  const customerStats = scopedActivity.stats;
  const statusCounts = customerStatusCounts(scopedActivity);
  function statusHref(status?: string, onlyHabitual = false) {
    const query = new URLSearchParams({ portfolio });
    if (params.q) query.set("q", params.q);
    if (params.segment) query.set("segment", params.segment);
    if (status) query.set("status", status);
    if (onlyHabitual) query.set("habitual", "1");
    return `${basePath}?${query}`;
  }
  const reputations = await customerReputations(session.companyId, result.data.map((customer) => customer.id));

  return (
    <ModulePage
      active={crmMode ? "crm" : "database"}
      description="Directorio de clientes con datos comerciales y de contacto."
      navigationAuthorization={navigationAuthorization}
      session={session}
      title="Clientes"
    >
      <div className="grid gap-5">
        <PageHeader
          actions={canCreateCustomers ? <ButtonLink href={crmMode ? "/crm/clientes" : `/customers/new?portfolio=${portfolio}`} variant={crmMode ? "secondary" : "primary"}>{crmMode ? "Volver a la base" : "+ Nuevo cliente"}</ButtonLink> : undefined}
          description="Base comercial de clientes con identificacion fiscal, contacto y segmentacion operativa."
          moduleIntro
          title="Clientes"
        />

        <nav aria-label="Carteras de clientes" className="flex flex-wrap gap-2">
          {CUSTOMER_PORTFOLIOS.map((option) => {
            const query = new URLSearchParams({ portfolio: option.value });
            if (params.q) query.set("q", params.q);
            if (params.segment) query.set("segment", params.segment);
            if (filters.status) query.set("status", filters.status);
            if (habitual) query.set("habitual", "1");
            return <Link key={option.value} href={`${basePath}?${query}`}
              aria-current={portfolio === option.value ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-5 text-sm font-bold ${portfolio === option.value ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-blue-600"}`}>
              {option.label}
            </Link>;
          })}
        </nav>
        <p className="text-sm text-[color:var(--muted)]">Cartera {portfolio}. Ambos grupos están disponibles al registrar pedidos.</p>

        {params.created ? (
          <div className="rounded-lg border border-[color:var(--success)] bg-[color:var(--success-subtle)] px-4 py-3 text-sm font-semibold text-[color:var(--success)]">
            Cliente cargado correctamente.
          </div>
        ) : null}

        {canCreateCustomers && crmMode ? (
          <Card className="scroll-mt-24 p-4" id="crear-cliente">
            <form action={createCustomerAction} className="grid gap-3">
              {crmMode ? <input name="returnTo" type="hidden" value={`/crm/clientes/nuevo?created=1&portfolio=${portfolio}`} /> : null}
              <div className="grid gap-3 lg:grid-cols-5">
                <Field htmlFor="customer-portfolio" label="Cartera" required>
                  <Select defaultValue={portfolio} id="customer-portfolio" name="portfolio" required>
                    {CUSTOMER_PORTFOLIOS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </Select>
                </Field>
                <Field htmlFor="customer-segment" label="Rubro comercial" required>
                  <Select defaultValue="" id="customer-segment" name="businessSegment" required>
                    <option disabled value="">Seleccionar rubro</option>
                    {CUSTOMER_BUSINESS_SEGMENTS.map((segment) => <option key={segment} value={segment}>{segment}</option>)}
                  </Select>
                </Field>
                <Field htmlFor="customer-name" label="Cliente" required>
                  <Input id="customer-name" name="name" required />
                </Field>
                <Field htmlFor="customer-business" label="Razon social" required>
                  <Input id="customer-business" name="businessName" required />
                </Field>
                <Field htmlFor="customer-tax-id" label="CUIT/DNI" required>
                  <Input id="customer-tax-id" name="taxId" required />
                </Field>
                <Field htmlFor="customer-vat" label="Condicion IVA" required>
                  <Select id="customer-vat" name="vatCondition" defaultValue="Consumidor Final" required>
                    {FISCAL_CONDITION_OPTIONS.map((condition) => (
                      <option key={condition} value={condition}>{condition}</option>
                    ))}
                  </Select>
                </Field>
                <Field htmlFor="customer-receipt-type" label="Comprobante asociado" required>
                  <Select defaultValue="" id="customer-receipt-type" name="receiptType" required>
                    <option disabled value="">
                      Seleccionar comprobante
                    </option>
                    {CUSTOMER_RECEIPT_OPTIONS.map((receiptType) => (
                      <option key={receiptType} value={receiptType}>
                        {receiptType}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="grid gap-3 lg:grid-cols-5">
                <Field htmlFor="customer-phone" label="Telefono" required>
                  <Input id="customer-phone" name="phone" required />
                </Field>
                <Field htmlFor="customer-price-list" label="Lista" required>
                  <Select id="customer-price-list" name="priceList" defaultValue={(portfolio === "minorista" ? activePriceLists.find((list) => list.name.trim().toLowerCase() === "minorista")?.name : undefined) ?? activePriceLists[0]?.name ?? ""} required>
                    {activePriceLists.length === 0 ? <option value="">Sin listas activas</option> : null}
                    {activePriceLists.map((list) => (
                      <option key={list.id} value={list.name}>
                        {list.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field htmlFor="customer-seller" label="Vendedor" required>
                  <Input id="customer-seller" name="seller" required />
                </Field>
                <Field htmlFor="customer-assigned-seller" label="Vendedor asignado (a cargo)" required>
                  <Input id="customer-assigned-seller" name="assignedSeller" required />
                </Field>
                <Field htmlFor="customer-city" label="Ciudad" required>
                  <Input id="customer-city" name="city" required />
                </Field>
                <Field htmlFor="customer-province" label="Provincia" required>
                  <Input id="customer-province" name="province" required />
                </Field>
              </div>
              <div className="grid gap-3 lg:grid-cols-[minmax(260px,1fr)_minmax(260px,1fr)_auto] lg:items-end">
                <Field htmlFor="customer-address" label="Direccion" required>
                  <Input id="customer-address" name="address" required />
                </Field>
                <Field htmlFor="customer-observation" label="Observacion">
                  <Textarea id="customer-observation" name="observation" rows={2} />
                </Field>
                <Button type="submit">Crear cliente</Button>
              </div>
            </form>
          </Card>
        ) : null}

        <Toolbar ariaLabel="Busqueda de clientes">
          <form
            action={crmMode ? "/crm/clientes/nuevo" : "/customers"}
            aria-label="Busqueda"
            className="grid w-full gap-3 md:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_180px_150px_190px_auto] xl:items-end"
          >
            <input name="portfolio" type="hidden" value={portfolio} />
            <Field htmlFor="customers-query" label="Buscar">
              <Input
                defaultValue={result.meta.query}
                id="customers-query"
                name="q"
                placeholder="Nombre, razon social, CUIT o telefono"
                type="search"
              />
            </Field>
            <Field htmlFor="customers-segment" label="Rubro">
              <Select defaultValue={params.segment ?? ""} id="customers-segment" name="segment">
                <option value="">Todos los rubros</option>
                <option value="unclassified">Sin clasificar</option>
                {CUSTOMER_BUSINESS_SEGMENTS.map((segment) => <option key={segment} value={segment}>{segment}</option>)}
              </Select>
            </Field>
            <Field htmlFor="customers-status" label="Estado">
              <Select key={filters.status ?? "todos"} defaultValue={filters.status ?? ""} id="customers-status" name="status">
                <option value="">Todos</option>
                <option value="activo">Activos</option>
                <option value="inactivo">Inactivos</option>
                <option value="riesgo">En riesgo</option>
              </Select>
            </Field>
            <label className="flex min-h-11 items-center gap-2 text-sm font-semibold" title="Activos con al menos una compra entregada en cada uno de los últimos 3 meses completos">
              <input key={String(habitual)} defaultChecked={habitual} name="habitual" type="checkbox" value="1" />
              Habituales (solo activos)
            </label>
            <div className="flex items-center gap-3">
              <Button type="submit">Filtrar</Button>
              {hasFilters ? <Link className="text-sm text-[color:var(--accent)] hover:underline" href={`${basePath}?portfolio=${portfolio}`}>Limpiar</Link> : null}
            </div>
          </form>
        </Toolbar>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {([
            { status: undefined, habitual: false, label: "Total de clientes", value: customerStats.total, detail: "Ver todos los estados" },
            { status: "activo", habitual: false, label: "Activos", value: statusCounts.activo, detail: "Con compras, dentro de su ritmo habitual" },
            { status: "riesgo", habitual: false, label: "En riesgo", value: statusCounts.riesgo, detail: "Superaron 1,25 veces su ciclo de compra" },
            { status: "inactivo", habitual: false, label: "Inactivos", value: statusCounts.inactivo, detail: "Sin compras o con compras demasiado antiguas" },
            { status: "activo", habitual: true, label: "Habituales", value: statusCounts.habitual, detail: "Activos con compras en cada uno de los últimos 3 meses completos" },
          ] as const).map(card => (
            <Link key={card.label} href={statusHref(card.status === filters.status && card.habitual === habitual ? undefined : card.status, card.status === filters.status && card.habitual === habitual ? false : card.habitual)}
              aria-current={card.status === filters.status && card.habitual === habitual ? "true" : undefined}
              aria-label={`${card.label}: ${card.value}. Filtrar clientes`}
              className={`block rounded-[var(--radius-xl)] transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${card.status === filters.status && card.habitual === habitual ? "ring-2 ring-blue-600" : ""}`}>
              <StatCard className="h-full p-3" label={card.label} detail={card.detail} value={formatNumber(card.value)} />
            </Link>
          ))}
        </div>

        <Card className="overflow-hidden">
          <DataTable
            caption="Listado paginado de clientes"
            className="rounded-none border-0 shadow-none"
            minWidth="1320px"
            mobileCards
            tableLabel="Clientes"
          >
            <DataTableHeader>
              <DataTableRow className="hover:bg-transparent">
                <DataTableHead className="w-24">Reputación</DataTableHead>
                <DataTableHead>Cliente</DataTableHead>
                <DataTableHead>Identificacion</DataTableHead>
                <DataTableHead>Contacto</DataTableHead>
                <DataTableHead>Ubicacion</DataTableHead>
                <DataTableHead>Rubro</DataTableHead>
                <DataTableHead>Lista</DataTableHead>
                <DataTableHead>Comprobante</DataTableHead>
                <DataTableHead>Estado</DataTableHead>
                <DataTableHead className="text-right">Acción</DataTableHead>
              </DataTableRow>
            </DataTableHeader>
            <DataTableBody>
              {result.data.length === 0 ? (
                <DataTableRow className="hover:bg-transparent">
                  <DataTableCell colSpan={10} data-mobile-empty>
                    <EmptyState
                      description={
                        hasFilters
                          ? "Ajustá la búsqueda o los filtros de rubro y estado."
                          : "Cuando existan clientes cargados apareceran en este listado paginado."
                      }
                      title={hasFilters ? "No hay clientes para estos filtros" : "No hay clientes cargados"}
                    />
                  </DataTableCell>
                </DataTableRow>
              ) : (
                result.data.map((customer) => {
                  const activity = customerActivity.byId[customer.id];
                  return (
                  <DataTableRow key={customer.id}>
                    <DataTableCell className="w-24 whitespace-nowrap" data-label="Reputación">
                      <CustomerReputation value={reputations[customer.id]} compact />
                    </DataTableCell>
                    <DataTableCell data-label="Cliente" data-mobile-primary>
                      <Link
                        className="max-w-[260px] break-words font-medium text-[color:var(--accent)] hover:underline"
                        href={crmMode ? `/crm/clientes/${customer.id}` : `/customers/${customer.id}`}
                      >
                        {customer.name || "Sin nombre"}
                      </Link>
                      <div className="mt-1 max-w-[260px] break-words text-xs text-[color:var(--muted)]">
                        {customer.businessName || customer.code || `ID ${customer.id}`}
                      </div>
                    </DataTableCell>
                    <DataTableCell className="whitespace-nowrap font-mono text-xs" data-label="Identificación">
                      {customer.taxIdType || "ID"} {customer.taxId || "-"}
                    </DataTableCell>
                    <DataTableCell className="whitespace-nowrap" data-label="Contacto">
                      {customer.phone || "-"}
                    </DataTableCell>
                    <DataTableCell className="text-[color:var(--muted)]" data-label="Ubicación">
                      <div className="max-w-[220px] break-words">
                        {[customer.city, customer.province].filter(Boolean).join(", ") || "-"}
                      </div>
                    </DataTableCell>
                    <DataTableCell data-label="Rubro">{customer.businessSegment || (customer.suggestedBusinessSegment ? <span title="Clasificación automática pendiente de revisión">{customer.suggestedBusinessSegment} *</span> : "Sin clasificar")}</DataTableCell>
                    <DataTableCell data-label="Lista">{customer.priceList || "-"}</DataTableCell>
                    <DataTableCell data-label="Comprobante">{customer.receiptType || "Sin configurar"}</DataTableCell>
                    <DataTableCell data-label="Estado">
                      {activity ? <div className="min-w-44 space-y-1">
                        <StatusBadge tone={customerStatusTone(customerActivityStatus(activity.state, activity.purchases, activity.daysSinceLastPurchase))}>{CUSTOMER_ACTIVITY_LABELS[customerActivityStatus(activity.state, activity.purchases, activity.daysSinceLastPurchase)]}</StatusBadge>
                        {activity.habitual ? <p className="text-xs font-semibold text-[color:var(--accent)]">Cliente habitual</p> : null}
                        <p className="text-xs text-[color:var(--muted)]">Última compra: {formatDate(activity.lastPurchase, "Sin compras")}</p>
                        {activity.averageDays !== null ? <p className="text-xs text-[color:var(--muted)]">
                          Ciclo: {activity.averageDays} días · {activity.delayDays! > 0 ? `${activity.delayDays} días de atraso` : "Sin atraso"}
                        </p> : <p className="text-xs text-[color:var(--muted)]">{activity.reason}</p>}
                      </div> : <span>Sin datos</span>}
                    </DataTableCell>
                    <DataTableCell className="text-right" data-label="Acción" data-mobile-actions>
                      <ButtonLink href={crmMode ? `/crm/clientes/${customer.id}` : `/customers/${customer.id}`} size="sm" variant="secondary">Ver ficha</ButtonLink>
                    </DataTableCell>
                  </DataTableRow>
                  );
                })
              )}
            </DataTableBody>
          </DataTable>
          <PaginationLinks
            basePath={crmMode ? "/crm/clientes/nuevo" : "/customers"}
            extraParams={{ segment: params.segment, portfolio, status: filters.status, habitual: habitual ? "1" : undefined }}
            page={result.meta.page}
            query={result.meta.query}
            totalPages={result.meta.totalPages}
          />
        </Card>
      </div>
    </ModulePage>
  );
}
