import { randomUUID } from "node:crypto";
import {
  materializeDueContractInstallments,
  readContracts,
  type ContractMaterializationResult,
  type ContractRow,
} from "@/lib/administration-contracts";
import { requireStaffSession } from "@/lib/auth";
import { withCompanyContext } from "@/lib/db";
import { hasContractInstallments } from "@/lib/monthly-cost-ledger";
import { requirePagePermission } from "@/lib/page-auth";
import { listPurchaseFormSuppliers } from "@/lib/purchases";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION,
  ADMIN_TREASURY_WRITE_PERMISSION,
  SUPPLIERS_READ_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";
import { localDateIso } from "@/lib/timezone";
import { readTreasuryAccounts } from "@/lib/treasury-read";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { ContractsWorkspace } from "./contracts-workspace";

export const dynamic = "force-dynamic";

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

export default async function AdministrationContractsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]);
  const params = await searchParams;
  const { companyId, userId } = session;
  if (!await hasContractInstallments(companyId))
    return <p role="status">Contratos estará disponible cuando termine la actualización de Administración.</p>;
  const today = localDateIso();
  const month = validAdministrationMonth(params.month) ?? today.slice(0, 7);
  const [canWrite, canReadTreasury, canWriteTreasury] = await Promise.all([
    sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_READ_PERMISSION]),
    sessionAllows(session, [ADMIN_TREASURY_WRITE_PERMISSION]),
  ]);
  const canPay = canWrite && canWriteTreasury && month === today.slice(0, 7);
  const creating = canWrite && params.new === "1";
  let contracts: ContractRow[];
  let blocked: ContractMaterializationResult["blocked"];
  let refreshFailed = false;

  const readOnly = () => withCompanyContext(companyId, (tx) => readContracts(tx, companyId), true);
  if (canWrite) {
    try {
      ({ contracts, blocked } = await withCompanyContext(companyId, async (tx) => {
        const result = await materializeDueContractInstallments(tx, companyId, userId, today);
        return { contracts: await readContracts(tx, companyId), blocked: result.blocked };
      }));
    } catch (error) {
      console.error("[Administration contract installments]", { companyId, error });
      refreshFailed = true;
      contracts = await readOnly();
    }
  } else {
    contracts = await readOnly();
  }

  const selected = contracts.find((contract) => contract.id === single(params.contract));
  const [suppliers, treasuryAccounts] = await Promise.all([
    creating && await sessionAllows(session, [SUPPLIERS_READ_PERMISSION]) ? listPurchaseFormSuppliers(companyId) : [],
    (((creating || selected?.plannedAccountId) && canReadTreasury) || (Boolean(selected) && canPay))
      ? readTreasuryAccounts(companyId, today, true) : [],
  ]);
  const accounts = treasuryAccounts.map(({ account_id, account, currency }) => ({ id: account_id, name: account, currency }));

  return <ContractsWorkspace
    accounts={accounts}
    blocked={blocked ?? []}
    canPay={canPay}
    canWrite={canWrite}
    contracts={contracts}
    creating={creating}
    filters={{
      q: single(params.q)?.trim().slice(0, 180),
      type: single(params.type),
      counterparty: single(params.counterparty),
      status: single(params.status),
    }}
    month={month}
    refreshFailed={refreshFailed}
    paymentRequestIds={canPay && selected ? Object.fromEntries(selected.schedule
      .filter((item) => item.obligationId && item.balanceCents !== null && item.balanceCents > 0)
      .map((item) => [item.obligationId!, randomUUID()])) : {}}
    requestIds={canWrite ? { create: randomUUID(), activate: randomUUID(), revise: randomUUID(), correct: randomUUID(), cancel: randomUUID() } : null}
    selected={selected}
    suppliers={suppliers.map(({ id, name }) => ({ id, name }))}
    today={today}
  />;
}
