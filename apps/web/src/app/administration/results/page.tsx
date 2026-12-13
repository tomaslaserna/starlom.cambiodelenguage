import { randomUUID } from "node:crypto";
import { requireStaffSession } from "@/lib/auth";
import { readManagerialResults } from "@/lib/administration-daily-read";
import { currentMonth } from "@/lib/month-range";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_METRICS_WRITE_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { readTreasuryAccounts } from "@/lib/treasury-read";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { ResultsWorkspace } from "./results-workspace";

export default async function AdministrationResultsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_METRICS_READ_PERMISSION]);
  const [canCreateExpense, canPayNow, canLeavePending, canReadSalaries] = await Promise.all([
    sessionAllows(session, [ADMIN_METRICS_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
  ]);
  const today = localDateIso();
  const [data, accounts] = await Promise.all([
    readManagerialResults(session.companyId, month),
    canCreateExpense && canPayNow ? readTreasuryAccounts(session.companyId, today, false) : [],
  ]);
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
      data={canReadSalaries ? data : {
        ...data,
        recurringItems: data.recurringItems.filter((item) => item.source !== "salary"),
      }}
      month={month}
      notice={typeof params.notice === "string" ? params.notice : undefined}
      requestId={randomUUID()}
      today={today}
    />
  );
}
