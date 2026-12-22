import { redirect } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import { requireStaffSession } from "@/lib/auth";
import {
  CUSTOMERS_READ_PERMISSION,
  QUOTES_CANCEL_PERMISSION,
  QUOTES_CREATE_PERMISSION,
  sessionAllows,
  sessionCanUseCrm,
} from "@/lib/route-auth";
import { getSalesPipeline, normalizeSalesPipelineFilters } from "@/lib/sales-pipeline";
import { normalizePipelineDetail, SalesPipelineBoard } from "./sales-pipeline-board";

export default async function SalesPipelinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireStaffSession();
  if (!(await sessionCanUseCrm(session))) redirect("/");

  const params = await searchParams;
  const detail = normalizePipelineDetail(params.detail);
  const filters = normalizeSalesPipelineFilters(params);
  const [data, canCreateQuote, canRejectQuote, canReadCustomer] = await Promise.all([
    getSalesPipeline(session, filters),
    sessionAllows(session, [QUOTES_CREATE_PERMISSION]),
    sessionAllows(session, [QUOTES_CANCEL_PERMISSION]),
    sessionAllows(session, [CUSTOMERS_READ_PERMISSION]),
  ]);

  return (
    <ModulePage
      active="sales-engine"
      description="Oportunidades actuales y cierres comerciales del período."
      session={session}
      title="Embudo comercial"
    >
      <SalesPipelineBoard data={data} detail={detail} page={params.page} permissions={{ canCreateQuote, canRejectQuote, canReadCustomer }} />
    </ModulePage>
  );
}
