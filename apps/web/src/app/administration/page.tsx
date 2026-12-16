import { redirect } from "next/navigation";
import { requireStaffSession } from "@/lib/auth";
import { readAdministrationOverview } from "@/lib/administration-daily-read";
import { currentMonth } from "@/lib/month-range";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_BALANCE_READ_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { administrationPaths, validAdministrationMonth, type AdministrationSearchParams } from "./administration-routes";
import { OverviewWorkspace } from "./overview-workspace";
import { listMonthlyAdministrationReports } from "@/lib/administration-report";

const legacyViews = {
  control: administrationPaths.overview,
  equity: administrationPaths.overview,
  results: administrationPaths.results,
  treasury: administrationPaths.treasury,
  obligations: administrationPaths.obligations,
};

export default async function AdministrationPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const { view } = params;

  if (typeof view === "string" && Object.hasOwn(legacyViews, view)) {
    const month = validAdministrationMonth(params.month ?? params.period);
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    if (typeof params.notice === "string") query.set("notice", params.notice);
    const href = legacyViews[view as keyof typeof legacyViews];
    redirect(query.size ? `${href}?${query}` : href);
  }

  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_BALANCE_READ_PERMISSION]);
  const [canReadResults, canReadTreasury, canReadObligations, canReadSalaries, canWritePayables] = await Promise.all([
    sessionAllows(session, [ADMIN_METRICS_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
  ]);
  const canDownloadReport = canReadResults && canReadTreasury && canReadObligations && canReadSalaries;
  const today = localDateIso();
  const [data,reports] = await Promise.all([
    readAdministrationOverview(session.companyId, month, today, {
      includeSalaries: canReadSalaries,
      materializeAs: canWritePayables && month === today.slice(0, 7) ? session.userId : undefined,
    }),
    canDownloadReport?listMonthlyAdministrationReports(session.companyId):Promise.resolve([]),
  ]);

  return (
    <OverviewWorkspace
      data={data}
      month={month}
      reports={reports}
      today={today}
      canDownloadReport={canDownloadReport}
      visibility={{ results: canReadResults, treasury: canReadTreasury, obligations: canReadObligations }}
    />
  );
}
