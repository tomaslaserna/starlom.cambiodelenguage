import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from "@/components/ui";
import type { TreasuryWorkspaceData } from "@/lib/administration-daily-read";
import { formatDate } from "@/lib/format";
import type { OutgoingEcheq } from "@/lib/outgoing-echeqs-read";
import { administrationPaths } from "../administration-routes";
import { EcheqList } from "../obligations/echeq-list";
import { AccountPanel } from "./account-panel";
import { MovementPanel } from "./movement-panel";
import { TransferPanel } from "./transfer-panel";
import { TaxPositionCard } from "./tax-position-card";

function money(value: number | null, currency: string) {
  if (value === null) return "Saldo inicial pendiente";
  return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(value);
}
const typeLabels: Record<string, string> = { bank: "Banco", cash: "Caja", wallet: "Billetera", other: "Otra" };

export function TreasuryWorkspace({
  canWrite,
  canReverseEcheqs = false,
  canWriteSalaries = false,
  data,
  echeqs,
  echeqRequestIds,
  filters = {},
  month,
  notice,
  requestIds,
  selectedEcheq,
  today,
}: {
  canWrite: boolean;
  canReverseEcheqs?: boolean;
  canWriteSalaries?: boolean;
  data: TreasuryWorkspaceData;
  echeqs?: OutgoingEcheq[];
  echeqRequestIds?: Record<string, string>;
  filters?: { account?: string; date?: string; direction?: string; query?: string };
  month: string;
  notice?: string;
  requestIds: { account: string; movement: string; transfer: string; accounts?: Record<string, string> };
  selectedEcheq?: string;
  today: string;
}) {
  const movements = data.movements.filter((movement) =>
    (!filters.account || movement.accountId === filters.account) &&
    (!filters.date || movement.date === filters.date) &&
    (!filters.direction || movement.direction === filters.direction) &&
    (!filters.query || `${movement.concept} ${movement.reference} ${movement.sourceLabel}`.toLocaleLowerCase("es").includes(filters.query.toLocaleLowerCase("es"))),
  );
  return <div className="grid gap-5">
    {notice ? <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900" role="status">{notice}</p> : null}
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><StatusBadge tone="accent">Administración diaria</StatusBadge><h2 className="mt-3 text-2xl font-black tracking-[-0.03em]">Tesorería</h2><p className="mt-1 text-sm text-[color:var(--muted)]">Saldos por cuenta y moneda, cobros automáticos y egresos auditados.</p></div>
      <form action={administrationPaths.treasury} className="flex items-end gap-2"><label className="grid gap-1 text-sm font-bold" htmlFor="treasury-month">Período<input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={month} id="treasury-month" name="month" type="month" /></label><button className="h-10 rounded-lg bg-[color:var(--accent)] px-4 text-sm font-bold text-white" type="submit">Ver</button></form>
    </div>

    <section aria-label="Saldos por moneda" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {data.byCurrency.map((group) => <Card key={group.currency}><CardHeader><CardTitle>{group.currency}</CardTitle></CardHeader><CardContent><strong className="text-2xl tabular-nums">{money(group.balance, group.currency)}</strong>{group.missingOpening ? <p className="mt-2 text-xs text-amber-700">{group.missingOpening} cuenta(s) sin saldo inicial; total parcial {money(group.recordedBalance, group.currency)}.</p> : <p className="mt-2 text-xs text-[color:var(--muted)]">Total consolidado sólo en {group.currency}.</p>}</CardContent></Card>)}
    </section>

    <TaxPositionCard
      availableArs={data.byCurrency.find((group) => group.currency === "ARS")?.recordedBalance ?? 0}
      partialBalance={Boolean(data.byCurrency.find((group) => group.currency === "ARS")?.missingOpening)}
      position={data.taxPosition}
    />

    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-black">Cuentas</h3>{canWrite ? <AccountPanel month={month} requestId={requestIds.account} /> : null}</div>
    <section className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      {data.accounts.map((account) => <Card key={account.id}>
        <CardHeader><div className="flex items-start justify-between gap-3"><div><CardTitle>{account.name}</CardTitle><p className="mt-1 text-xs text-[color:var(--muted)]">{typeLabels[account.accountType] ?? account.accountType}{account.institution ? ` · ${account.institution}` : ""} · {account.currency}</p></div>{canWrite ? <AccountPanel account={account} month={month} requestId={requestIds.accounts?.[account.id] ?? requestIds.account} /> : null}</div></CardHeader>
        <CardContent className="grid gap-3">
          <strong className="text-2xl tabular-nums">{money(account.balance, account.currency)}</strong>
          <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-[color:var(--muted)]">Ingresos del período</dt><dd className="mt-1 font-bold text-emerald-700">{money(account.inflows, account.currency)}</dd></div><div><dt className="text-xs text-[color:var(--muted)]">Egresos del período</dt><dd className="mt-1 font-bold text-red-700">{money(account.outflows, account.currency)}</dd></div><div className="col-span-2"><dt className="text-xs text-[color:var(--muted)]">Última actividad</dt><dd className="mt-1 font-bold">{account.lastActivity ? formatDate(account.lastActivity) : "Sin movimientos"}</dd></div></dl>
          <details className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-3 text-sm"><summary className="cursor-pointer font-bold">Conciliación</summary><p className="mt-2 text-[color:var(--muted)]">{account.statementDate ? `Último saldo informado al ${formatDate(account.statementDate)}.` : "Todavía no tiene saldo inicial conciliado."}</p></details>
        </CardContent>
      </Card>)}
    </section>

    {canWrite ? <div className="grid gap-4 xl:grid-cols-2"><MovementPanel accounts={data.accounts} month={month} requestId={requestIds.movement} today={today} /><TransferPanel accounts={data.accounts} month={month} requestId={requestIds.transfer} today={today} /></div> : null}

    {echeqs ? <EcheqList
      canDebit={canWrite && month === today.slice(0, 7)}
      canReverse={canReverseEcheqs && canWrite && month === today.slice(0, 7)}
      canWriteSalaries={canWriteSalaries}
      instruments={echeqs}
      month={month}
      requestIds={echeqRequestIds}
      selectedId={selectedEcheq}
      today={today}
    /> : null}

    <Card><CardHeader><CardTitle>Movimientos del período</CardTitle><p className="text-xs text-[color:var(--muted)]">Los cobros confirmados se incorporan de forma automática y no se cargan nuevamente.</p></CardHeader><CardContent className="grid gap-4">
      <form action={administrationPaths.treasury} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <input name="month" type="hidden" value={month} />
        <select className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={filters.account ?? ""} name="account"><option value="">Todas las cuentas</option>{data.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select>
        <select className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={filters.direction ?? ""} name="direction"><option value="">Ingresos y egresos</option><option value="inflow">Ingresos</option><option value="outflow">Egresos</option></select>
        <label className="sr-only" htmlFor="treasury-filter-date">Filtrar por fecha</label><input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={filters.date ?? ""} id="treasury-filter-date" max={`${month}-31`} min={`${month}-01`} name="date" type="date" />
        <input className="h-10 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel)] px-3" defaultValue={filters.query ?? ""} name="query" placeholder="Buscar concepto o referencia" />
        <button className="h-10 rounded-lg border border-[color:var(--border)] px-4 text-sm font-bold" type="submit">Filtrar</button>
      </form>
      <div className="grid gap-2">{movements.length ? movements.map((movement) => <article className="grid gap-2 rounded-xl border border-[color:var(--border)] px-4 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center" key={movement.id}><span className="text-xs text-[color:var(--muted)]">{formatDate(movement.date)}</span><div><strong>{movement.concept}</strong><p className="text-xs text-[color:var(--muted)]">{movement.account} · {movement.sourceLabel}{movement.reference ? ` · ${movement.reference}` : ""}</p></div><strong className={`tabular-nums ${movement.direction === "inflow" ? "text-emerald-700" : "text-red-700"}`}>{movement.direction === "inflow" ? "+" : "−"}{money(movement.amount, movement.currency)}</strong></article>) : <p className="text-sm text-[color:var(--muted)]">No hay movimientos para estos filtros.</p>}</div>
    </CardContent></Card>

    {(data.pendingReconciliations || data.differences.length) ? <details className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><summary className="cursor-pointer font-black">Revisiones de conciliación ({data.pendingReconciliations + data.differences.length})</summary><p className="mt-2">{data.pendingReconciliations} líneas bancarias pendientes o parciales.</p>{data.differences.map((issue) => <p className="mt-1" key={issue.paymentId}>Diferencia {money(issue.difference, "ARS")} · {issue.reference || issue.paymentId}</p>)}</details> : null}
  </div>;
}

