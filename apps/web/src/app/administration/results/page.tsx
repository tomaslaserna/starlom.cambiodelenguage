import { randomUUID } from "node:crypto";
import { requireStaffSession } from "@/lib/auth";
import { readManagerialResults, readUnifiedObligations } from "@/lib/administration-daily-read";
import { currentMonth } from "@/lib/month-range";
import { readMonthlyCostLedger } from "@/lib/monthly-cost-ledger";
import { readCostMonth } from "@/lib/monthly-costs";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_METRICS_WRITE_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { readTreasuryAccounts } from "@/lib/treasury-read";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { ResultsWorkspace } from "./results-workspace";

function nextMonth(month: string) {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

export default async function AdministrationResultsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_METRICS_READ_PERMISSION]);
  const [canCreateExpense, canPayNow, canLeavePending, canReadSalaries, canInitializeCosts, canReadContracts] = await Promise.all([
    sessionAllows(session, [ADMIN_METRICS_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
  ]);
  const today = localDateIso();
  const [data, accounts, costLedger, salaryObligations] = await Promise.all([
    readManagerialResults(session.companyId, month, {
      today,
      includeContracts: canReadContracts,
      materializeAs: canLeavePending && month === today.slice(0, 7) ? session.userId : undefined,
    }),
    canPayNow && (canCreateExpense || canReadSalaries && canInitializeCosts && canLeavePending)
      ? readTreasuryAccounts(session.companyId, today, false) : [],
    canCreateExpense ? readMonthlyCostLedger(session.companyId) : null,
    canReadSalaries ? readUnifiedObligations(session.companyId, today, { includeSalaries: true }) : null,
  ]);
  const costDetail = costLedger && month >= costLedger.state.baselineMonth
    ? readCostMonth(costLedger.state, month)
    : null;
  const lastProtectedMonth = costLedger ? Object.keys(costLedger.state.snapshots).sort().at(-1) : undefined;
  const effectiveMonth = lastProtectedMonth && month <= lastProtectedMonth ? nextMonth(lastProtectedMonth) : month;
  const recurringManagement = costLedger && costDetail ? {
    canInitialize: false,
    initialized: true,
    revision: costLedger.state.revision,
    selectedMonth: month,
    effectiveMonth,
    locked: Boolean(costLedger.state.snapshots[month]),
    items: costDetail.rows.flatMap((row) => {
      const cost = costLedger.state.costs.find((candidate) => candidate.id === row.id);
      if (!cost || cost.id.startsWith("expense:occasional:") || row.status === "expired" || cost.source === "salary" && !canReadSalaries) return [];
      return [{
        id: row.id,
        name: row.name,
        source: cost.source,
        editable: cost.source === "expense" || canInitializeCosts,
        amountCents: row.amountCents,
        totalCents: row.totalCents,
        status: row.status,
        durationMonths: cost.durationMonths,
      }];
    }),
  } : !costLedger && canCreateExpense ? {
    canInitialize: canInitializeCosts,
    initialized: false,
    revision: 0,
    selectedMonth: month,
    effectiveMonth: month,
    locked: false,
    items: [],
  } : null;
  const salaryRows = salaryObligations?.rows.filter((row) => row.kind === "salary" && row.salaryPeriod === month) ?? [];
  const salaryKey = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("es");
  const salarySettlements = Object.fromEntries(data.recurringItems.filter((item) => item.source === "salary").map((item) => {
    const row = salaryRows.find((candidate) => candidate.costId === item.id
      || `salary:${candidate.id}` === item.id
      || salaryKey(candidate.beneficiary) === salaryKey(item.name));
    if (!row) return [item.id, {
      status: "pending" as const, beneficiary: item.name, period: month,
      original: item.totalCents / 100, paid: 0, balance: item.totalCents / 100,
    }];
    return [item.id, {
      status: row.bucket === "closed" || (row.balance ?? 0) <= 0.005 ? "paid" as const
        : row.source === "sueldo" ? "pending" as const : "open" as const,
      beneficiary: row.beneficiary, period: month, original: row.original ?? item.totalCents / 100,
      paid: row.paid, balance: row.balance ?? 0,
      obligationId: row.source === "sueldo" ? undefined : row.id, source: row.source,
      accountId: row.accountId, currency: row.currency,
    }];
  }));
  return (
    <ResultsWorkspace
      accounts={accounts.filter((account) => account.currency === "ARS").map((account) => ({
        id: account.account_id,
        name: account.account,
        currency: account.currency,
      }))}
      canCreateExpense={canCreateExpense}
      canLeavePending={canLeavePending}
      canPayNow={canPayNow}
      canPaySalaries={canLeavePending && canPayNow && canInitializeCosts && month === today.slice(0, 7)}
      data={canReadSalaries ? data : {
        ...data,
        recurringItems: data.recurringItems.filter((item) => item.source !== "salary"),
      }}
      month={month}
      notice={typeof params.notice === "string" ? params.notice : undefined}
      requestId={randomUUID()}
      recurringManagement={recurringManagement}
      salaryRequestIds={Object.fromEntries(data.recurringItems.filter((item) => item.source === "salary").map((item) => [item.id, randomUUID()]))}
      salarySettlements={salarySettlements}
      today={today}
    />
  );
}
