import { notFound } from "next/navigation";
import { requireStaffSession } from "@/lib/auth";
import { requirePagePermission } from "@/lib/page-auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
} from "@/lib/route-auth";
import { validAdministrationMonth, type AdministrationSearchParams } from "../administration-routes";
import { LegacyAdministrationWorkspace } from "../legacy-workspace";
import { CostObligationsWorkspace } from "./workspace";

export const dynamic = "force-dynamic";

export default async function AdministrationObligationsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  if (params.section !== "payments") return LegacyAdministrationWorkspace({ params, view: "obligations" });

  if (process.env.COST_OBLIGATIONS_ENABLED !== "true") notFound();
  const session = await requireStaffSession();
  await requirePagePermission(session, [ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION]);
  await requirePagePermission(session, [ADMIN_TREASURY_READ_PERMISSION]);
  await requirePagePermission(session, [ADMIN_METRICS_READ_PERMISSION]);
  await requirePagePermission(session, [ADMIN_SALARIES_READ_PERMISSION]);

  return (
    <CostObligationsWorkspace
      endpoint="/api/administration/cost-obligations"
      initialMonth={validAdministrationMonth(params.month ?? params.period)}
      unified={process.env.UNIFIED_PAYMENTS_ENABLED === "true"}
    />
  );
}
