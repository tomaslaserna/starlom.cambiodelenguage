import { notFound, redirect } from "next/navigation";
import { requireStaffSession } from "@/lib/auth";
import { validCostMonth } from "@/lib/cost-month";
import type { AdministrationSearchParams } from "../administration-routes";
import { LegacyAdministrationWorkspace } from "../legacy-workspace";
import { canAccessCostPayments, costPaymentsEnabled } from "../payment-workspace-access";
import { CostObligationsWorkspace } from "./workspace";

export const dynamic = "force-dynamic";

export default async function AdministrationObligationsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  if (params.section !== "payments") return LegacyAdministrationWorkspace({ params, view: "obligations" });

  if (!costPaymentsEnabled()) notFound();
  const session = await requireStaffSession();
  if (!(await canAccessCostPayments(session))) redirect("/");

  return (
    <CostObligationsWorkspace
      endpoint="/api/administration/cost-obligations"
      initialMonth={validCostMonth(params.month ?? params.period)}
      unified={process.env.UNIFIED_PAYMENTS_ENABLED === "true"}
    />
  );
}
