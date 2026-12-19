import { getAdminMetrics } from "@/lib/admin-metrics";
import { readContracts } from "@/lib/administration-contracts";
import { reportMonthKeys, reportRange, weeklySalesProgression } from "@/lib/administration-report-domain";
import { readUnifiedObligations } from "@/lib/administration-daily-read";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import { readFiscalVatSummaryIfAvailable } from "@/lib/fiscal-ledger";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { netSalesAmountSql } from "@/lib/sales-vat";
import { localDateIso } from "@/lib/timezone";
import { readTreasuryAccounts, validCustomerPaymentSql } from "@/lib/treasury-read";
import { buildTreasuryTaxPosition } from "@/lib/treasury-tax-position";

export const ADMINISTRATION_REPORT_VERSION = 1;

type SalesRow = {
  id: string; date: string; customer: string; client_id: string | null; seller: string;
  gross: string; net: string; cost: string; cost_known: boolean;
};

export type AdministrationReportSnapshot = Awaited<ReturnType<typeof buildAdministrationReportSnapshot>>;

function sum(values: number[]) { return Math.round(values.reduce((total, value) => total + Math.round(value * 100), 0)) / 100; }
function reportAsOf(to: string, today: string) { return to < today ? to : today; }
function groupSales(rows: SalesRow[], key: (row: SalesRow) => string) {
  const groups = new Map<string, SalesRow[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return [...groups.values()];
}

export async function buildAdministrationReportSnapshot(companyId: number, from: string, to: string, today = localDateIso()) {
  const range = reportRange(from, to, today);
  const asOf = reportAsOf(to, today);
  const months = reportMonthKeys(from, to);
  const salesResult = await queryWithCompanyContext<SalesRow>(companyId, `
    SELECT s.id::text, s.sale_date::text AS date,
      COALESCE(c.display_name, s.client_name, 'Sin cliente') AS customer,
      s.client_id::text, COALESCE(NULLIF(s.seller_name,''), NULLIF(c.seller_name,''), 'Sin vendedor') AS seller,
      COALESCE(s.total_amount,0)::text AS gross,
      COALESCE(s.source_net_amount, ${netSalesAmountSql("s.total_amount", "s")})::text AS net,
      COALESCE(s.source_cost_amount, lines.cost,0)::text AS cost,
      (s.source_cost_amount IS NOT NULL OR lines.cost_known) AS cost_known
    FROM sales s
    LEFT JOIN clients c ON c.id=s.client_id AND c.empresa_id=s.empresa_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(si.quantity*COALESCE(si.unit_cost_snapshot,p.cost,0)),0) AS cost,
        COUNT(*)>0 AND bool_and(COALESCE(si.unit_cost_snapshot,p.cost,0)>0) AS cost_known
      FROM sale_items si LEFT JOIN products p ON p.id=si.product_id AND p.empresa_id=si.empresa_id
      WHERE si.sale_id=s.id AND si.empresa_id=s.empresa_id
    ) lines ON true
    WHERE s.empresa_id=$1 AND ${canonicalSalesSourceSql("s")}
      AND ${normalizedOrderStatusSql("s")}='entregado'
      AND s.sale_date >= $2::date AND s.sale_date < $3::date
    ORDER BY s.sale_date,s.id`, [companyId, from, range.endExclusive]);

  const noteResult = await queryWithCompanyContext<{ net: string; gross: string; cost: string }>(companyId, `
    SELECT COALESCE(SUM(${netSalesAmountSql("CASE WHEN sid.class_name='ND' THEN sid.amount ELSE -sid.amount END", "s")}),0)::text AS net,
      COALESCE(SUM(CASE WHEN sid.class_name='ND' THEN sid.amount ELSE -sid.amount END),0)::text AS gross,
      COALESCE(SUM(CASE WHEN sid.class_name='ND' THEN note_cost.cost ELSE -note_cost.cost END),0)::text AS cost
    FROM sales_internal_documents sid
    JOIN sales s ON s.id=sid.sale_id AND s.empresa_id=sid.empresa_id
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM((entry->>'quantity')::numeric*COALESCE(NULLIF(entry->>'unitCost','')::numeric,
        (SELECT MAX(si.unit_cost_snapshot) FROM sale_items si WHERE si.sale_id=s.id AND si.empresa_id=s.empresa_id AND si.product_id=NULLIF(entry->>'id','')::uuid),p.cost,0)),0) AS cost
      FROM jsonb_array_elements(sid.detail_json) entry
      LEFT JOIN products p ON p.id=NULLIF(entry->>'id','')::uuid AND p.empresa_id=sid.empresa_id
    ) note_cost ON true
    WHERE sid.empresa_id=$1 AND (sid.fiscal=false OR sid.operational_document_id IS NULL)
      AND ${canonicalSalesSourceSql("s")} AND ${normalizedOrderStatusSql("s")}='entregado'
      AND sid.issue_date >= $2::date AND sid.issue_date < $3::date`, [companyId, from, range.endExclusive]);

  const customers = await queryWithCompanyContext<{ kind: "new" | "lost"; name: string; event_date: string }>(companyId, `
    WITH history AS (
      SELECT s.client_id, COALESCE(c.display_name,s.client_name,'Sin cliente') AS name,
        MIN(s.sale_date) AS first_sale, MAX(s.sale_date) AS last_sale
      FROM sales s LEFT JOIN clients c ON c.id=s.client_id AND c.empresa_id=s.empresa_id
      WHERE s.empresa_id=$1 AND s.client_id IS NOT NULL AND ${canonicalSalesSourceSql("s")}
        AND ${normalizedOrderStatusSql("s")}='entregado' AND s.sale_date < $3::date
      GROUP BY s.client_id,c.display_name,s.client_name
    )
    SELECT 'new'::text AS kind,name,first_sale::text AS event_date FROM history
      WHERE first_sale >= $2::date AND first_sale < $3::date
    UNION ALL
    SELECT 'lost'::text,name,(last_sale+INTERVAL '91 days')::date::text FROM history
      WHERE last_sale+INTERVAL '91 days' >= $2::date AND last_sale+INTERVAL '91 days' < $3::date
    ORDER BY event_date,name`, [companyId, from, range.endExclusive]);

  const daily = new Map<string, number>();
  for (const sale of salesResult.rows) daily.set(sale.date, (daily.get(sale.date) ?? 0) + Number(sale.gross));
  const grossSales = sum(salesResult.rows.map(row => Number(row.gross)));
  const note = noteResult.rows[0];
  const netSales = sum([...salesResult.rows.map(row => Number(row.net)), Number(note?.net ?? 0)]);
  const grossCost = sum([...salesResult.rows.map(row => Number(row.cost)), Number(note?.cost ?? 0)]);
  const grossWithAdjustments = sum([grossSales, Number(note?.gross ?? 0)]);
  const monthMetrics = await Promise.all(months.map(month => getAdminMetrics(companyId, { kind: "month", key: month })));
  const operatingCosts = sum(monthMetrics.map(metric => metric.margin.operatingCosts));
  const collectionsResult = await queryWithCompanyContext<{ total: string }>(companyId, `
    SELECT COALESCE(SUM(p.amount),0)::text AS total FROM payments p
    WHERE p.empresa_id=$1 AND p.payment_date >= $2::date AND p.payment_date < $3::date
      AND ${validCustomerPaymentSql("p")}`, [companyId, from, range.endExclusive]);

  const [accounts, treasuryMovements, obligations, contracts, vatRows] = await Promise.all([
    readTreasuryAccounts(companyId, asOf, true),
    queryWithCompanyContext<{ id: string; account_id: string; account: string; account_type: string; currency: string; date: string; direction: "inflow"|"outflow"; amount: string; concept: string; source_type: string; reference: string }>(companyId, `
      SELECT m.id::text,m.account_id::text,a.name AS account,a.account_type,a.currency,m.movement_date::text AS date,
        m.direction,m.amount::text,m.concept,m.source_type,COALESCE(m.reference,'') AS reference
      FROM admin_treasury_movements m JOIN admin_treasury_accounts a ON a.id=m.account_id AND a.empresa_id=m.empresa_id
      WHERE m.empresa_id=$1 AND m.movement_date >= $2::date AND m.movement_date < $3::date
      ORDER BY m.movement_date,m.id`, [companyId, from, range.endExclusive]),
    readUnifiedObligations(companyId, asOf, { includeSalaries: true }),
    withCompanyContext(companyId, tx => readContracts(tx, companyId), true),
    Promise.all(months.map(month => readFiscalVatSummaryIfAvailable(companyId, month))),
  ]);
  const movements = treasuryMovements.rows.map(row => ({
    id: row.id, accountId: row.account_id, account: row.account, accountType: row.account_type, currency: row.currency,
    date: row.date, direction: row.direction, amount: Number(row.amount), concept: row.concept,
    sourceType: row.source_type, reference: row.reference,
  }));
  const vat = vatRows.every(Boolean) ? {
    salesVatDebit: sum(vatRows.map(row => row!.salesVatDebit)), debitNotesVat: sum(vatRows.map(row => row!.debitNotesVat)),
    creditNotesVat: sum(vatRows.map(row => row!.creditNotesVat)), purchaseVatCredit: sum(vatRows.map(row => row!.purchaseVatCredit)),
  } : null;
  const taxPosition = buildTreasuryTaxPosition({
    vat,
    accounts: accounts.map(account => ({ id: account.account_id, accountType: account.account_type, currency: account.currency })),
    movements,
  });

  return {
    version: ADMINISTRATION_REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    period: { ...range, asOf, months, provisional: range.monthlyKey === null || range.partialFuture },
    executive: {
      grossSales: grossWithAdjustments, netSales, tickets: salesResult.rows.length,
      averageTicket: salesResult.rows.length ? grossSales / salesResult.rows.length : 0,
      uniqueCustomers: new Set(salesResult.rows.map(row => row.client_id).filter(Boolean)).size,
      newCustomers: customers.rows.filter(row => row.kind === "new").length,
      lostCustomers: customers.rows.filter(row => row.kind === "lost").length,
      collections: Number(collectionsResult.rows[0]?.total ?? 0),
    },
    sales: {
      progression: weeklySalesProgression(from, to, [...daily].map(([date,total]) => ({ date,total }))),
      topCustomers: groupSales(salesResult.rows, row => row.customer).map(rows => ({
        name: rows[0].customer, tickets: rows.length, total: sum(rows.map(row => Number(row.gross))),
      })).sort((a,b) => b.total-a.total).slice(0,15),
      bySeller: groupSales(salesResult.rows, row => row.seller).map(rows => ({
        name: rows[0].seller, tickets: rows.length, total: sum(rows.map(row => Number(row.gross))),
      })).sort((a,b) => b.total-a.total),
      missingCostTickets: salesResult.rows.filter(row => !row.cost_known).length,
    },
    customers: {
      new: customers.rows.filter(row => row.kind === "new").map(row => ({ name: row.name, date: row.event_date })),
      lost: customers.rows.filter(row => row.kind === "lost").map(row => ({ name: row.name, date: row.event_date })),
      lostDefinition: "Cliente cuya última compra entregada cumplió 91 días sin una nueva compra durante el período.",
    },
    results: {
      netSales, grossCost, grossProfit: netSales-grossCost, operatingCosts,
      operatingResult: netSales-grossCost-operatingCosts,
      basis: range.monthlyKey ? "Cierre del mes calendario." : "Ventas del rango y costos operativos comprometidos de cada mes alcanzado.",
    },
    treasury: {
      accounts: accounts.map(account => ({
        id: account.account_id, name: account.account, type: account.account_type, currency: account.currency,
        balance: account.statement_date ? Number(account.balance) : null, recordedBalance: Number(account.balance),
        statementDate: account.statement_date,
      })),
      movements, taxPosition,
      inflowsArs: sum(movements.filter(row => row.currency==="ARS" && row.direction==="inflow").map(row => row.amount)),
      outflowsArs: sum(movements.filter(row => row.currency==="ARS" && row.direction==="outflow").map(row => row.amount)),
    },
    obligations: {
      asOf, totalArs: obligations.total,
      rows: obligations.rows.filter(row => row.bucket !== "closed").map(row => ({
        kind: row.sourceLabel, concept: row.concept, beneficiary: row.beneficiary, dueDate: row.dueDate,
        balance: row.balance, currency: row.currency, status: row.status,
      })),
      qualityIssues: obligations.qualityIssues.map(issue => issue.label),
    },
    contracts: contracts.map(contract => ({
      id: contract.id, name: contract.name, kind: contract.kind, counterparty: contract.counterparty,
      status: contract.status, currency: contract.currency, amount: contract.amountCents/100,
      startDate: contract.startDate, endDate: contract.endDate,
      installments: contract.schedule.length, paidInstallments: contract.schedule.filter(item => item.status === "paid").length,
      nextDue: contract.schedule.find(item => !["paid","cancelled","replaced"].includes(item.status))?.dueDate ?? null,
    })),
  };
}

export async function listMonthlyAdministrationReports(companyId: number) {
  const ready = await queryWithCompanyContext<{ ready: boolean }>(companyId,
    "SELECT to_regclass('public.admin_monthly_reports') IS NOT NULL AS ready");
  if (!ready.rows[0]?.ready) return [];
  const result = await queryWithCompanyContext<{ id: string; period: string; report_version: number; generated_at: string; generated_by: string }>(companyId, `
    SELECT r.id::text,r.period,r.report_version,r.generated_at::text,
      COALESCE(p.full_name,p.username,'Usuario') AS generated_by
    FROM admin_monthly_reports r LEFT JOIN profiles p ON p.id=r.generated_by
    WHERE r.empresa_id=$1 ORDER BY r.period DESC`, [companyId]);
  return result.rows.map(row => ({ id: row.id, period: row.period, version: row.report_version, generatedAt: row.generated_at, generatedBy: row.generated_by }));
}

export async function getAdministrationReport(companyId: number, actor: string, from: string, to: string, today = localDateIso()) {
  const range = reportRange(from,to,today);
  if (!range.monthlyKey || range.partialFuture) return { snapshot: await buildAdministrationReportSnapshot(companyId,from,to,today), archived: false };
  const existing = await queryWithCompanyContext<{ snapshot: AdministrationReportSnapshot }>(companyId,
    "SELECT snapshot FROM admin_monthly_reports WHERE empresa_id=$1 AND period=$2", [companyId,range.monthlyKey]);
  if (existing.rows[0]) return { snapshot: existing.rows[0].snapshot, archived: true };
  const snapshot = await buildAdministrationReportSnapshot(companyId,from,to,today);
  const stored = await withCompanyContext(companyId, async tx => {
    await tx.query(`INSERT INTO admin_monthly_reports(empresa_id,period,report_version,snapshot,generated_by)
      VALUES($1,$2,$3,$4::jsonb,$5) ON CONFLICT(empresa_id,period) DO NOTHING`,
      [companyId,range.monthlyKey,ADMINISTRATION_REPORT_VERSION,JSON.stringify(snapshot),actor]);
    return (await tx.query<{ snapshot: AdministrationReportSnapshot }>(
      "SELECT snapshot FROM admin_monthly_reports WHERE empresa_id=$1 AND period=$2", [companyId,range.monthlyKey])).rows[0].snapshot;
  });
  return { snapshot: stored, archived: true };
}
