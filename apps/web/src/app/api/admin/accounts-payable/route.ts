import { handleApiError, ok } from "@/lib/api-response";
import { getAccountsPayable } from "@/lib/admin-metrics";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION, ADMIN_SALARIES_READ_PERMISSION, PURCHASES_READ_PERMISSION,
  requireApiSession, sessionAllows,
} from "@/lib/route-auth";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireApiSession([ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION, PURCHASES_READ_PERMISSION]);
    const [includeSalaries, includeContracts] = await Promise.all([
      sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]),
      sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]),
    ]);
    const data = await getAccountsPayable(session.companyId, undefined, undefined, { includeSalaries, includeContracts });
    return ok(data);
  } catch (error) {
    return handleApiError(error);
  }
}

