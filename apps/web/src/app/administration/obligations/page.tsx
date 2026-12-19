import { randomUUID } from "node:crypto";
import { requireStaffSession } from "@/lib/auth";
import { readUnifiedObligations } from "@/lib/administration-daily-read";
import { currentMonth } from "@/lib/month-range";
import { readOutgoingEcheqs } from "@/lib/outgoing-echeqs-read";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { readTreasuryAccounts } from "@/lib/treasury-read";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { ObligationsWorkspace } from "./obligations-workspace";

export const dynamic = "force-dynamic";
function single(value: string | string[] | undefined) { return typeof value === "string" ? value : undefined; }
export default async function AdministrationObligationsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]);
  const [canWritePayables, canWriteTreasury, canReadSalaries, canWriteSalaries] = await Promise.all([
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_WRITE_PERMISSION]),
  ]);
  const today = localDateIso();
  const isCurrentMonth = month === today.slice(0, 7);
  const canWrite = canWritePayables && canWriteTreasury && isCurrentMonth;
  const [data, rawAccounts, echeqs] = await Promise.all([
    readUnifiedObligations(session.companyId, today, {
      includeSalaries: canReadSalaries,
      materializeAs: isCurrentMonth && canWritePayables ? session.userId : undefined,
    }),
    canWriteTreasury && isCurrentMonth ? readTreasuryAccounts(session.companyId, today, true) : [],
    readOutgoingEcheqs(session.companyId, canReadSalaries, true),
  ]);
  const accounts = rawAccounts.map((account) => ({ id: account.account_id, name: account.account, currency: account.currency, accountType: account.account_type }));
  return <ObligationsWorkspace
    accounts={accounts}
    canDebit={canWriteTreasury && isCurrentMonth}
    canWrite={canWrite}
    canWriteSalaries={canWriteSalaries}
    canConfirmSalaries={canWritePayables && canWriteSalaries && isCurrentMonth}
    data={data}
    echeqs={echeqs}
    echeqRequestIds={Object.fromEntries(echeqs.map((instrument) => [instrument.id, randomUUID()]))}
    filters={{ type: single(params.type), due: single(params.due), beneficiary: single(params.beneficiary), account: single(params.account) }}
    month={month}
    notice={single(params.notice)}
    requestIds={Object.fromEntries(data.rows.map((row) => [row.key, randomUUID()]))}
    readOnlyReason={isCurrentMonth ? undefined : "historical"}
    selectedEcheq={single(params.echeq)}
    today={today}
  />;
}
