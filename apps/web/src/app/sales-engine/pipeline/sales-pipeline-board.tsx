import Link from "next/link";
import { AppIcon, Button, ButtonLink, Card, Field, Input, PageHeader, Select, StatusBadge } from "@/components/ui";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import type { SalesPipelineFilters, SalesPipelineResult } from "@/lib/sales-pipeline";
import type { SalesPipelineOpportunity, SalesPipelineSource, SalesPipelineStage } from "@/lib/sales-pipeline-domain";
import { SalesPipelineActionButton, SalesPipelineActions } from "./sales-pipeline-action-dialog";

const PAGE_SIZE = 25;
const PIPELINE_PATH = "/sales-engine/pipeline";
const STAGES: Record<SalesPipelineStage, { label: string; tone: "info" | "accent" | "warning" | "success" | "neutral" | "danger" }> = {
  sin_contactar: { label: "Sin contactar", tone: "neutral" },
  conversacion: { label: "En conversación", tone: "info" },
  presupuestado: { label: "Presupuestado", tone: "accent" },
  por_definir: { label: "Por definir", tone: "warning" },
  ganado: { label: "Ganado", tone: "success" },
  perdido: { label: "Perdido", tone: "danger" },
};
const STAGE_KEYS = Object.keys(STAGES) as SalesPipelineStage[];
const SOURCES: Record<SalesPipelineSource, { label: string; action: string }> = {
  lead: { label: "Prospecto", action: "Abrir prospecto" },
  quote: { label: "Presupuesto", action: "Abrir presupuesto" },
  sale: { label: "Venta", action: "Abrir venta" },
};
const DETAILS = {
  open: "Oportunidades abiertas",
  quoted: "Oportunidades abiertas cotizadas",
  "quote-conversion": "Presupuestos resueltos",
  "lead-conversion": "Leads resueltos",
};
type PipelineDetail = keyof typeof DETAILS;
type BoardPermissions = {
  canCreateQuote: boolean;
  canRejectQuote: boolean;
  canReadCustomer: boolean;
};

export function normalizePipelineDetail(raw: string | string[] | undefined): PipelineDetail | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value && Object.hasOwn(DETAILS, value) ? value as PipelineDetail : undefined;
}

function detailHref(filters: SalesPipelineFilters, detail?: PipelineDetail, page = 1) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  if (detail) params.set("detail", detail);
  if (page > 1) params.set("page", String(page));
  return `${PIPELINE_PATH}?${params}#pipeline-detail`;
}

function openOpportunity({ stage }: SalesPipelineOpportunity) {
  return stage !== "ganado" && stage !== "perdido";
}

function countLabel(count: number) {
  return `${formatNumber(count)} ${count === 1 ? "oportunidad" : "oportunidades"}`;
}

function conversionLabel(rate: number | null) {
  return rate === null ? "Sin base suficiente" : new Intl.NumberFormat("es-AR", {
    style: "percent", maximumFractionDigits: 1,
  }).format(rate);
}

function PipelineMetrics({ data }: { data: SalesPipelineResult }) {
  const { filters: { from, to, sellerId }, metrics } = data;
  const period = { from, to, sellerId };
  const cards = [
    { label: "Oportunidades abiertas", value: formatNumber(metrics.openCount), href: detailHref(period, "open") },
    { label: "Monto abierto cotizado", value: formatCurrency(metrics.openAmount), href: detailHref(period, "quoted") },
    { label: "Ganadas", value: formatNumber(metrics.wonCount), amount: formatCurrency(metrics.wonAmount), href: detailHref({ ...period, stage: "ganado" }) },
    { label: "Perdidas", value: formatNumber(metrics.lostCount), amount: formatCurrency(metrics.lostAmount), href: detailHref({ ...period, stage: "perdido" }) },
    { label: "Conversión de presupuestos", value: conversionLabel(metrics.quoteConversion), href: detailHref(period, "quote-conversion") },
    { label: "Conversión de leads", value: conversionLabel(metrics.leadConversion), href: detailHref(period, "lead-conversion") },
  ];
  return (
    <section aria-label="Indicadores comerciales" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6 xl:gap-3">
      {cards.map(({ label, value, href, amount }) => (
        <Card className="h-full transition-colors hover:border-[color:var(--accent)]" key={label}>
          <Link className="flex h-full min-w-0 flex-col gap-1.5 rounded-[inherit] p-3 sm:p-4" href={href} prefetch={false}>
            <span className="erp-text-caption font-semibold text-[color:var(--muted)]">{label}</span>
            <strong className="erp-text-title-sm tabular-nums [overflow-wrap:anywhere]">{value}</strong>
            {amount ? <span className="erp-text-caption tabular-nums [overflow-wrap:anywhere]">{amount}</span> : null}
          </Link>
        </Card>
      ))}
    </section>
  );
}

function PipelineFilters({ data }: { data: SalesPipelineResult }) {
  const { filters, sellers, canFilterBySeller, stageTotals } = data;
  return (
    <Card className="p-3 sm:p-4">
      <form action={PIPELINE_PATH} aria-label="Filtros del embudo" className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" method="get">
        <Field htmlFor="pipeline-from" label="Desde">
          <Input defaultValue={filters.from} id="pipeline-from" name="from" type="date" />
        </Field>
        <Field htmlFor="pipeline-to" label="Hasta">
          <Input defaultValue={filters.to} id="pipeline-to" name="to" type="date" />
        </Field>
        {canFilterBySeller ? (
          <Field htmlFor="pipeline-seller" label="Vendedor">
            <Select defaultValue={filters.sellerId ?? ""} id="pipeline-seller" name="sellerId">
              <option value="">Todos</option>
              {sellers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              {filters.sellerId && !sellers.some(({ id }) => id === filters.sellerId)
                ? <option value={filters.sellerId}>Sin oportunidades asignadas</option> : null}
            </Select>
          </Field>
        ) : null}
        <Field htmlFor="pipeline-source" label="Origen">
          <Select defaultValue={filters.source ?? ""} id="pipeline-source" name="source">
            <option value="">Todos</option>
            {Object.entries(SOURCES).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </Field>
        <Field htmlFor="pipeline-query" label="Buscar">
          <Input defaultValue={filters.query ?? ""} id="pipeline-query" name="query" placeholder="Cliente o presupuesto" type="search" />
        </Field>
        <Field className="lg:hidden" htmlFor="pipeline-stage" label="Etapa">
          <Select defaultValue={filters.stage ?? ""} id="pipeline-stage" name="stage">
            <option value="">Todas las etapas</option>
            {STAGE_KEYS.map((stage) => (
              <option key={stage} value={stage}>
                {STAGES[stage].label} · {stageTotals[stage]?.count ? countLabel(stageTotals[stage].count) : "Al día"}
              </option>
            ))}
          </Select>
        </Field>
        <Button leadingIcon={<AppIcon className="h-4 w-4" name="filter" />} type="submit" variant="secondary">
          Aplicar filtros
        </Button>
      </form>
    </Card>
  );
}

function PipelineStages({ data }: { data: SalesPipelineResult }) {
  const { filters, stageTotals } = data;
  return (
    <nav aria-label="Etapas del embudo" className="hidden gap-2 lg:grid lg:grid-cols-6">
      {STAGE_KEYS.map((stage) => {
        const total = stageTotals[stage];
        const { label, tone } = STAGES[stage];
        const selected = filters.stage === stage;
        return (
          <Card className={selected ? "border-[color:var(--accent)] bg-[#f3f8ff]" : "transition-colors hover:border-[color:var(--accent)]"} key={stage}>
            <Link aria-current={selected ? "true" : undefined} className="flex h-full min-w-0 flex-col items-start gap-1.5 rounded-[inherit] p-2.5 xl:p-3.5" href={detailHref({ ...filters, stage })} prefetch={false}>
              <strong className="erp-text-body-sm [overflow-wrap:anywhere]">{label}</strong>
              <StatusBadge tone={tone}>{total?.count ? formatNumber(total.count) : "Al día"}</StatusBadge>
              <span className="erp-text-caption tabular-nums [overflow-wrap:anywhere]">{formatCurrency(total?.amount ?? 0)}</span>
            </Link>
          </Card>
        );
      })}
    </nav>
  );
}

function OpportunityCard({ opportunity, permissions, canManageLead, canAccessCustomer, conversion }: {
  opportunity: SalesPipelineOpportunity;
  permissions: BoardPermissions;
  canManageLead: boolean;
  canAccessCustomer: boolean;
  conversion: boolean;
}) {
  const { primary, stage, value, related, accountName, responsibleName, ageDays, approximateAge, nextFollowupOn, overdue, customerId } = opportunity;
  const { source, href, documentId, documentNumber } = primary;
  const open = openOpportunity(opportunity);
  const canFollowupLead = open && source === "lead" && canManageLead;
  const canFollowupQuote = open && source === "quote";
  const customerHref = customerId && canAccessCustomer && permissions.canReadCustomer ? `/crm/clientes/${encodeURIComponent(customerId)}` : null;
  const quoteCustomer = canAccessCustomer && customerId ? `customerId=${encodeURIComponent(customerId)}` : `leadId=${encodeURIComponent(documentId)}`;
  const { label: stageLabel, tone } = STAGES[stage];
  const outcome = source === "quote"
    ? (stage === "ganado" ? "Aceptado" : "Rechazado")
    : (stage === "ganado" ? "Convertido" : "Descartado");
  const relatedLabel = related.length === 1 ? "1 documento relacionado" : `${formatNumber(related.length)} documentos relacionados`;

  return (
    <article className="min-w-0">
      <Card className="grid gap-4 p-4 sm:p-5">
        <header className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h3 className="erp-text-title-sm font-bold">{accountName}</h3>
            <p className="erp-text-body-sm text-[color:var(--muted)]">{SOURCES[source].label}{documentNumber ? ` · ${documentNumber}` : null}</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <StatusBadge tone={tone}>{conversion ? outcome : stageLabel}</StatusBadge>
            {overdue ? <StatusBadge tone="danger">Atrasado</StatusBadge> : null}
          </div>
        </header>
        <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4 [&_dd]:font-semibold [&_dd]:[overflow-wrap:anywhere] [&_dt]:erp-text-caption [&_dt]:text-[color:var(--muted)]">
          <div><dt>Responsable</dt><dd>{responsibleName}</dd></div>
          <div><dt>Monto</dt><dd>{value === null ? "Sin monto cotizado" : formatCurrency(value)}</dd></div>
          <div>
            <dt>{approximateAge ? "Antigüedad aproximada" : "Días en etapa"}</dt>
            <dd>{ageDays === null ? "Sin fecha registrada" : `${formatNumber(ageDays)} ${ageDays === 1 ? "día" : "días"}`}</dd>
          </div>
          <div>
            <dt>{open ? "Próximo contacto" : "Fecha de cierre"}</dt>
            <dd>{open ? (nextFollowupOn ? formatDate(nextFollowupOn) : "Sin fecha") : (primary.closedAt ? formatDate(primary.closedAt) : "Sin fecha")}</dd>
          </div>
        </dl>
        {related.length ? (
          <details className="erp-text-body-sm">
            <summary className="w-fit cursor-pointer font-semibold">{relatedLabel}</summary>
            <ul className="mt-2 grid gap-1 text-[color:var(--accent)]">
              {related.map((document) => <li key={document.id}><Link className="hover:underline [overflow-wrap:anywhere]" href={document.href} prefetch={false}>{SOURCES[document.source].label}{document.documentNumber ? ` · ${document.documentNumber}` : ` · ${document.accountName || accountName}`}</Link></li>)}
            </ul>
          </details>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ButtonLink href={href} prefetch={false} size="sm" variant="secondary">{SOURCES[source].action}</ButtonLink>
          {customerHref ? <ButtonLink href={customerHref} prefetch={false} size="sm" variant="outline">Abrir Ficha 360</ButtonLink> : null}
          {canFollowupLead ? <ButtonLink href={`/crm/leads?lead=${encodeURIComponent(documentId)}`} prefetch={false} size="sm" variant="outline">Contactar / reprogramar</ButtonLink> : null}
          {open && source === "lead" && permissions.canCreateQuote ? <ButtonLink href={`/quotes/new?${quoteCustomer}`} prefetch={false} size="sm" variant="outline">Presupuestar</ButtonLink> : null}
          {canFollowupQuote ? <SalesPipelineActionButton accountName={accountName} documentId={documentId} operation="reschedule" source="quote" /> : null}
          {canFollowupLead || (canFollowupQuote && permissions.canRejectQuote) ? (
            <SalesPipelineActionButton accountName={accountName} documentId={documentId} operation="lose" source={source === "quote" ? "quote" : "lead"} />
          ) : null}
        </div>
      </Card>
    </article>
  );
}

export function SalesPipelineBoard({ data, detail, permissions, page }: {
  page?: string | string[];
  data: SalesPipelineResult;
  detail?: PipelineDetail;
  permissions: BoardPermissions;
}) {
  const { filters, opportunities, conversionDetails } = data;
  const conversion = detail === "quote-conversion" || detail === "lead-conversion";
  let visible = opportunities;
  if (detail === "open") visible = opportunities.filter(openOpportunity);
  if (detail === "quoted") visible = opportunities.filter((item) => openOpportunity(item) && item.value !== null);
  if (detail === "quote-conversion") visible = conversionDetails.quote;
  if (detail === "lead-conversion") visible = conversionDetails.lead;

  const requestedPage = Number(Array.isArray(page) ? page[0] : page);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, pages) : 1;
  const pageItems = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const leadIds = new Set(data.manageableLeadIds);
  const customerIds = new Set(data.accessibleCustomerIds);
  const title = detail ? DETAILS[detail] : filters.stage ? STAGES[filters.stage].label : "Oportunidades";
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader className="lg:hidden" title="Embudo comercial" description="Oportunidades actuales y cierres comerciales del período." />
      <PipelineMetrics data={data} />
      <PipelineFilters key={detailHref(filters, detail)} data={data} />
      <PipelineStages data={data} />
      <section aria-labelledby="pipeline-detail-title" className="grid min-w-0 scroll-mt-20 gap-3" id="pipeline-detail">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h2 className="erp-text-title-sm font-bold" id="pipeline-detail-title">{title}</h2>
            {conversion ? <p className="erp-text-body-sm text-[color:var(--muted)]">{formatNumber(visible.length)} documentos resueltos en el período</p>
              : <p className="erp-text-body-sm text-[color:var(--muted)]">
                  {countLabel(visible.length)}
                  {!detail && filters.stage ? <span className="tabular-nums lg:hidden"> · {formatCurrency(data.stageTotals[filters.stage]?.amount ?? 0)}</span> : null}
                </p>}
          </div>
          {detail || filters.stage ? <ButtonLink href={detailHref({ ...filters, stage: undefined })} prefetch={false} size="sm" variant="ghost">Todas las etapas</ButtonLink> : null}
        </header>
        {pageItems.length ? (
          <SalesPipelineActions key={detailHref(filters, detail, currentPage)}>
            {pageItems.map((opportunity) => (
              <OpportunityCard
                canAccessCustomer={opportunity.customerId !== null && customerIds.has(opportunity.customerId)}
                canManageLead={opportunity.leadId !== null && leadIds.has(opportunity.leadId)}
                conversion={conversion}
                key={opportunity.key}
                opportunity={opportunity}
                permissions={permissions}
              />
            ))}
          </SalesPipelineActions>
        ) : (
          <Card className="flex items-start gap-3 p-4 sm:p-5">
            <AppIcon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[color:var(--muted)]" name={conversion ? "chart" : "clock"} />
            <div>
              <h3 className="erp-text-body font-bold">{conversion ? "Sin base suficiente" : "Al día"}</h3>
              <p className="erp-text-body-sm text-[color:var(--muted)]">
                {conversion ? "No hay documentos resueltos en el período y alcance elegidos." : "No hay oportunidades para esta selección. Podés cambiar la etapa o los filtros."}
              </p>
            </div>
          </Card>
        )}
        {pages > 1 ? (
          <nav aria-label="Páginas del detalle" className="flex flex-wrap items-center justify-center gap-2">
            {currentPage > 1 ? <ButtonLink href={detailHref(filters, detail, currentPage - 1)} prefetch={false} size="sm" variant="outline">Anterior</ButtonLink> : null}
            <span className="erp-text-body-sm tabular-nums">Página {formatNumber(currentPage)} de {formatNumber(pages)}</span>
            {currentPage < pages ? <ButtonLink href={detailHref(filters, detail, currentPage + 1)} prefetch={false} size="sm" variant="outline">Siguiente</ButtonLink> : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
