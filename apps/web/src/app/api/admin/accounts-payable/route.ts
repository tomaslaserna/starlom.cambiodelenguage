import { handleApiError, ok } from "@/lib/api-response";
import { getAccountsPayable } from "@/lib/admin-metrics";
import { ADMIN_SALARIES_READ_PERMISSION, requireApiSession, sessionAllows } from "@/lib/route-auth";

export const runtime = "nodejs";

export async function GET() {
  try {
    const session = await requireApiSession([
      { resource: "admin.cuentas_por_pagar", action: "ver" },
      { resource: "compras", action: "ver" },
    ]);
    const includeSalaries = await sessionAllows(session, [ADMIN_SALARIES_READ_PERMISSION]);
    const data = await getAccountsPayable(session.companyId, undefined, undefined, { includeSalaries });
    return ok(data);
  } catch (error) {
    return handleApiError(error);
  }
}

