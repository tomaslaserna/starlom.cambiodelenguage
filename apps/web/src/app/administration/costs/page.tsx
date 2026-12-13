import { requireStaffSession } from "@/lib/auth";
import { requirePagePermission } from "@/lib/page-auth";
import { ADMIN_METRICS_READ_PERMISSION, ADMIN_SALARIES_READ_PERMISSION } from "@/lib/route-auth";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { canAccessCostPayments } from "../payment-workspace-access";
import { ErpMonthlyCostsWorkspace } from "./workspace";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_METRICS_READ_PERMISSION]);
  await requirePagePermission(session, [ADMIN_SALARIES_READ_PERMISSION]);
  const params = await searchParams;
  const canAccessPayments = await canAccessCostPayments(session);

  return (
    <ErpMonthlyCostsWorkspace
      endpoint="/api/administration/monthly-costs"
      initialMonth={validAdministrationMonth(params.month ?? params.period)}
      canAccessPayments={canAccessPayments}
    />
  );
}
