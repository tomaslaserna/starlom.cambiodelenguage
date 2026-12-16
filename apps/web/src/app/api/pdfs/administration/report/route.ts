import { type NextRequest } from "next/server";
import { getAdministrationReport } from "@/lib/administration-report";
import { handleApiError } from "@/lib/api-response";
import { buildAdministrationReportPdf } from "@/lib/pdf/administration-report";
import { pdfResponse } from "@/lib/pdf/renderer";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION, ADMIN_BALANCE_READ_PERMISSION, ADMIN_METRICS_READ_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION, ADMIN_TREASURY_READ_PERMISSION, requireApiSession, requireSessionPermission,
} from "@/lib/route-auth";

export const runtime="nodejs";

export async function GET(request:NextRequest){
  try{
    const session=await requireApiSession([ADMIN_BALANCE_READ_PERMISSION]);
    for(const permission of [ADMIN_METRICS_READ_PERMISSION,ADMIN_TREASURY_READ_PERMISSION,ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,ADMIN_SALARIES_READ_PERMISSION])
      await requireSessionPermission(session,[permission]);
    const from=request.nextUrl.searchParams.get("from")??"";
    const to=request.nextUrl.searchParams.get("to")??"";
    const {snapshot}=await getAdministrationReport(session.companyId,session.userId,from,to);
    return pdfResponse(await buildAdministrationReportPdf(snapshot),false);
  }catch(error){return handleApiError(error);}
}
