import Link from "next/link";
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input, Select, StatusBadge } from "@/components/ui";
import { contractAttention } from "@/lib/administration-contract-attention";
import type { ContractMaterializationResult, ContractRow } from "@/lib/administration-contracts";
import { buildContractSchedule } from "@/lib/contract-schedule";
import { formatCurrency, formatDate } from "@/lib/format";
import { administrationHref, administrationPaths } from "../administration-routes";
import { ContractCreateForm, ContractPanel } from "./contract-panel";

const kinds = { rental: "Alquiler", loan: "Préstamo", service: "Servicio", insurance: "Seguro", other: "Otro" };
const statuses = { active: "Activo", draft: "Borrador", completed: "Finalizado", cancelled: "Cancelado" };
const monthFormatter = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" });
const linkClass = "font-semibold text-[color:var(--accent)] hover:underline";

type Filters = { q?: string; type?: string; counterparty?: string; status?: string };
type Option = { id: string; name: string };
type Props = {
  accounts: (Option & { currency: string })[];
  blocked: NonNullable<ContractMaterializationResult["blocked"]>;
  canPay: boolean;
  canWrite: boolean;
  contracts: ContractRow[];
  creating: boolean;
  filters: Filters;
  month: string;
  refreshFailed: boolean;
  paymentRequestIds: Record<string, string>;
  requestIds: { create: string; activate: string; revise: string; correct: string; cancel: string } | null;
  selected?: ContractRow;
  suppliers: Option[];
  today: string;
};

function counterpartyName(contract: ContractRow) {
  return contract.counterparty || (contract.supplierId ? "Proveedor vinculado" : "");
}

function remainingInstallments(contract: ContractRow) {
  return contract.schedule.filter((item) =>
    item.status === "scheduled" || item.status === "pending" || item.status === "partially_paid" || item.status === "instrumented");
}

function matchesSearch(text: string, search: string) {
  const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-AR");
  return normalize(text).includes(normalize(search));
}

function totalsForPanel(contract: ContractRow) {
  const revisionSchedule = buildContractSchedule({ ...contract, revisions: contract.revisions.filter((item) => !item.correctionInstallmentId) });
  const actual = new Map(contract.schedule.map((item) => [item.number, item.amountCents]));
  const beforeTracking = contract.nextUnpaidNumber - 1;
  return {
    count: beforeTracking + revisionSchedule.length,
    paid: contract.schedule.filter((item) => item.status === "paid").length,
    pending: remainingInstallments(contract).length,
    amountCents: revisionSchedule.reduce((sum, item) => sum + (actual.get(item.number) ?? item.amountCents), beforeTracking * contract.amountCents),
  };
}

export function ContractsWorkspace({
  accounts, blocked, canPay, canWrite, contracts, creating, filters, month, paymentRequestIds, refreshFailed, requestIds, selected, suppliers, today,
}: Props) {
  const blockedById = new Map(blocked.map((item) => [item.contractId, item]));
  const summaries = contracts.map((contract) => ({
    contract,
    ...contractAttention(contract, today, blockedById.get(contract.id)),
    next: remainingInstallments(contract)[0],
  }));
  const parties = [...new Set(contracts.map(counterpartyName).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es-AR"));
  const filtered = summaries.filter(({ contract }) =>
    (!filters.type || contract.kind === filters.type)
    && (!filters.status || contract.status === filters.status)
    && (!filters.counterparty || counterpartyName(contract) === filters.counterparty)
    && (!filters.q || matchesSearch(`${contract.name} ${counterpartyName(contract)}`, filters.q)),
  ).sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention)
    || (a.next?.dueDate ?? "9999").localeCompare(b.next?.dueDate ?? "9999")
    || a.contract.name.localeCompare(b.contract.name, "es-AR"));
  const active = summaries.filter(({ contract }) => contract.status === "active");
  const upcoming = summaries.filter(({ contract }) => contract.status === "active" || contract.status === "cancelled")
    .flatMap(({ contract }) => remainingInstallments(contract).filter((item) => item.dueDate >= today).map((item) => ({ contract, item })))
    .sort((a, b) => a.item.dueDate.localeCompare(b.item.dueDate)).slice(0, 4);
  const monthly = new Map<string, number>();
  for (const contract of contracts) {
    if (contract.status === "draft") continue;
    const item = contract.schedule.find((item) => item.period === month && item.status !== "cancelled" && item.status !== "replaced");
    if (item) monthly.set(item.currency, (monthly.get(item.currency) ?? 0) + item.amountCents);
  }
  const stats = [
    { label: "Contratos activos", count: active.length },
    { label: "Requieren atención", count: summaries.filter((entry) => entry.needsAttention).length },
    { label: "Por finalizar", count: summaries.filter((entry) => entry.endingSoon).length },
    { label: "Incompletos", count: summaries.filter((entry) => entry.incomplete).length },
  ];

  function href(selection: { contract?: string; new?: string } = {}, preserveFilters = true) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...(preserveFilters ? filters : {}), ...selection })) {
      if (value) params.set(key, value);
    }
    const query = params.toString();
    return administrationHref(`${administrationPaths.contracts}${query ? `?${query}` : ""}`, month);
  }
  const detailHref = (id: string) => `${href({ contract: id })}#ficha-contrato`;

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-black tracking-tight">Contratos</h1>
      {canWrite && !creating ? <Link className="rounded-lg bg-[color:var(--accent)] px-4 py-2.5 text-sm font-bold text-white"
        href={`${href({ new: "1" })}#ficha-contrato`} prefetch={false}>Nuevo contrato</Link> : null}
    </header>

    {blocked.length || refreshFailed ? <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" role="alert">
      <p className="font-bold">Revisá la generación de cuotas</p>
      {refreshFailed ? <p className="mt-1">No se pudieron actualizar las obligaciones de contratos. Recargá la página para volver a intentar.</p> : null}
      {blocked.length ? <ul className="mt-1 grid list-disc gap-1 pl-5">
        {blocked.map((item) => <li key={item.contractId}>
          <Link className="underline" href={detailHref(item.contractId)} prefetch={false}>{item.message}</Link>
        </li>)}
      </ul> : null}
    </div> : null}

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map(({ label, count }) => <Card key={label}>
        <CardHeader><CardTitle>{label}</CardTitle></CardHeader>
        <CardContent><strong className="text-2xl tabular-nums">{count}</strong></CardContent>
      </Card>)}
    </div>

    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Compromiso de {monthFormatter.format(new Date(`${month}-01T00:00:00Z`))}</CardTitle></CardHeader>
        <CardContent>
          {[...monthly].sort(([a], [b]) => a.localeCompare(b)).map(([currency, cents]) => <p className="flex items-baseline gap-2" key={currency}>
            <span className="text-xs font-medium text-[color:var(--muted)]">{currency}</span>
            <strong className="text-xl tabular-nums">{formatCurrency(cents / 100, currency)}</strong>
          </p>)}
          {monthly.size === 0 ? <p className="text-sm text-[color:var(--muted)]">Sin cuotas en este período</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Próximos vencimientos</CardTitle></CardHeader>
        <CardContent>
          {upcoming.length ? <ul className="grid gap-2 text-sm">
            {upcoming.map(({ contract, item }) => <li className="flex justify-between gap-3" key={`${contract.id}-${item.number}`}>
              <Link className={`${linkClass} min-w-0 break-words`} href={detailHref(contract.id)} prefetch={false}>{contract.name} · Cuota {item.number}</Link>
              <time className="shrink-0 tabular-nums" dateTime={item.dueDate}>{formatDate(item.dueDate)}</time>
            </li>)}
          </ul> : <p className="text-sm text-[color:var(--muted)]">Sin próximos vencimientos</p>}
        </CardContent>
      </Card>
    </div>

    <div className={creating || selected ? "grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "min-w-0"}>
      <section aria-label="Listado de contratos" className="grid min-w-0 gap-3">
        <form action={administrationPaths.contracts} className="grid grid-cols-2 items-end gap-3 rounded-xl border border-[color:var(--border)] bg-[color:var(--panel)] p-4" method="get">
          <Field htmlFor="contract-month" label="Mes">
            <Input defaultValue={month} id="contract-month" name="month" type="month" />
          </Field>
          <Field htmlFor="contract-search" label="Buscar">
            <Input id="contract-search" name="q" type="search" defaultValue={filters.q} maxLength={180} />
          </Field>
          <Field htmlFor="contract-type" label="Tipo">
            <Select id="contract-type" name="type" defaultValue={filters.type ?? ""}>
              <option value="">Todos</option>
              {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field htmlFor="contract-counterparty-filter" label="Contraparte">
            <Select id="contract-counterparty-filter" name="counterparty" defaultValue={filters.counterparty ?? ""}>
              <option value="">Todas</option>
              {parties.map((party) => <option key={party} value={party}>{party}</option>)}
            </Select>
          </Field>
          <Field htmlFor="contract-status" label="Estado">
            <Select id="contract-status" name="status" defaultValue={filters.status ?? ""}>
              <option value="">Todos</option>
              {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <div className="flex flex-wrap items-center gap-4">
            <Button size="sm" type="submit" variant="secondary">Filtrar</Button>
            {Object.values(filters).some(Boolean) ? <Link className={`${linkClass} text-sm`} href={href({}, false)} prefetch={false}>Limpiar filtros</Link> : null}
          </div>
        </form>
        {filtered.length ? <ul className="grid min-w-0 gap-2">
          {filtered.map(({ contract, next, endingSoon, incomplete, issue }) => <li key={contract.id}>
            <Link aria-current={selected?.id === contract.id && !creating ? "true" : undefined}
              className="grid min-w-0 gap-2 rounded-xl border border-[color:var(--border)] bg-[color:var(--panel)] p-4 hover:border-[color:var(--accent)] aria-[current=true]:border-[color:var(--accent)]"
              href={detailHref(contract.id)} prefetch={false}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="min-w-0 break-words font-bold">{contract.name}</h2>
                <StatusBadge tone={contract.status === "active" ? "success" : "neutral"}>{statuses[contract.status]}</StatusBadge>
              </div>
              <div className="flex flex-wrap justify-between gap-1 text-sm text-[color:var(--muted)]">
                <p>{kinds[contract.kind]}{counterpartyName(contract) ? ` · ${counterpartyName(contract)}` : ""}</p>
                {next ? <p className="tabular-nums">{formatDate(next.dueDate)} · {formatCurrency(next.amountCents / 100, next.currency)}</p> : null}
              </div>
              {endingSoon || incomplete || issue ? <div className="flex flex-wrap gap-2">
                {endingSoon ? <StatusBadge tone="warning">Por finalizar</StatusBadge> : null}
                {incomplete ? <StatusBadge tone="warning">Incompleto</StatusBadge> : null}
                {issue ? <StatusBadge tone="warning">Revisar cuota</StatusBadge> : null}
              </div> : null}
              {issue ? <p className="text-sm text-amber-800">{issue}</p> : null}
            </Link>
          </li>)}
        </ul> : <p className="rounded-xl border border-[color:var(--border)] p-4 text-sm text-[color:var(--muted)]">
          {contracts.length ? "No hay contratos que coincidan con los filtros." : "Todavía no hay contratos cargados."}
        </p>}
      </section>

      {creating && requestIds ? <ContractCreateForm accounts={accounts} closeHref={href()} contractHref={href()}
        kinds={kinds} requestId={requestIds.create} suppliers={suppliers} today={today} />
        : selected ? <ContractPanel
          accounts={accounts}
          canPay={canPay}
          closeHref={href()}
          contract={selected}
          counterparty={counterpartyName(selected)}
          key={selected.id}
          next={remainingInstallments(selected)[0]}
          month={month}
          paymentRequestIds={paymentRequestIds}
          plannedAccount={accounts.find((account) => account.id === selected.plannedAccountId)?.name}
          requestIds={requestIds}
          status={statuses[selected.status]}
          today={today}
          totals={totalsForPanel(selected)}
          type={kinds[selected.kind]}
        /> : null}
    </div>
  </div>;
}
