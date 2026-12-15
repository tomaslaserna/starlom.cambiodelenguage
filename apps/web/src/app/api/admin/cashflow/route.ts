import { handleApiError, ok } from "@/lib/api-response";
import { getCashflow } from "@/lib/admin-metrics";
import { ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION, ADMIN_SALARIES_READ_PERMISSION, requireApiSession, sessionAllows } from "@/lib/route-auth";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireApiSession([
      { resource: "admin.tesoreria", action: "ver" },
      { resource: "cobranzas", action: "ver" },
    ]);
    const includeSalaries = await sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]);
    const includeContracts = await sessionAllows(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]);
    const data = await getCashflow(session.companyId, undefined, { includeContracts, includeSalaries });
    return ok(data);
  } catch (error) {
    return handleApiError(error);
  }
}

