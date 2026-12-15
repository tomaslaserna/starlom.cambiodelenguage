import { randomUUID } from "node:crypto";
import { requireStaffSession } from "@/lib/auth";
import { readTreasuryWorkspace } from "@/lib/administration-daily-read";
import { currentMonth } from "@/lib/month-range";
import { readOutgoingEcheqs } from "@/lib/outgoing-echeqs-read";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION, ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION, ADMIN_SALARIES_READ_PERMISSION, ADMIN_SALARIES_WRITE_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION, ADMIN_TREASURY_WRITE_PERMISSION, sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { TreasuryWorkspace } from "./treasury-workspace";

function single(value: string | string[] | undefined) { return typeof value === "string" ? value : undefined; }

export default async function AdministrationTreasuryPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const month = validAdministrationMonth(params.month ?? params.period) ?? currentMonth();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_TREASURY_READ_PERMISSION]);
  const [canWrite, canReadPayables, canWritePayables, canReadSalaries, canWriteSalaries] = await Promise.all([
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_SALARIES_WRITE_PERMISSION]),
  ]);
  const today = localDateIso();
  const [data, echeqs] = await Promise.all([
    readTreasuryWorkspace(session.companyId, { kind: "month", key: month }, today, {
      includeSalaries: canReadSalaries, includeContracts: canReadPayables,
    }),
    readOutgoingEcheqs(session.companyId, canReadSalaries, canReadPayables),
  ]);
  return <TreasuryWorkspace
    canWrite={canWrite}
    canReverseEcheqs={canWritePayables}
    canWriteSalaries={canWriteSalaries}
    data={data}
    echeqs={echeqs}
    echeqRequestIds={Object.fromEntries(echeqs.map((instrument) => [instrument.id, randomUUID()]))}
    filters={{ account: single(params.account), date: single(params.date), direction: single(params.direction), query: single(params.query) }}
    month={month}
    notice={single(params.notice)}
    requestIds={{
      account: randomUUID(),
      movement: randomUUID(),
      transfer: randomUUID(),
      accounts: Object.fromEntries(data.accounts.map((account) => [account.id, randomUUID()])),
    }}
    selectedEcheq={single(params.echeq)}
    today={today}
  />;
}
