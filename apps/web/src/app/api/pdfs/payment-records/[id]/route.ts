import { type NextRequest } from "next/server";
import { handleApiError } from "@/lib/api-response";
import { buildPaymentRecordPdf } from "@/lib/pdf/documents";
import { pdfResponse } from "@/lib/pdf/renderer";
import { uuidParam } from "@/lib/request-body";
import { COLLECTIONS_READ_PERMISSION, CRM_READ_PERMISSION, requireApiSession, sessionAllows } from "@/lib/route-auth";
import { assertVendorOwnsClient } from "@/lib/crm";
import { queryWithCompanyContext } from "@/lib/db";
import { ApiError } from "@/lib/api-response";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireApiSession([COLLECTIONS_READ_PERMISSION, CRM_READ_PERMISSION]);
    const { id } = await context.params;
    if (!(await sessionAllows(session,[COLLECTIONS_READ_PERMISSION]))) {
      const result=await queryWithCompanyContext<{client_id:string}>(session.companyId,"SELECT client_id::text FROM payments WHERE id=$1::uuid AND empresa_id=$2 AND entity_type IN ('cliente','cobro')",[uuidParam(id,"Pago"),session.companyId],{cache:false});
      if(!result.rows[0]?.client_id)throw new ApiError(404,"Pago no encontrado");
      await assertVendorOwnsClient(session,result.rows[0].client_id);
    }
    const file = await buildPaymentRecordPdf(session.companyId, uuidParam(id, "Registro"));
    return pdfResponse(file, request.nextUrl.searchParams.get("download") !== "1");
  } catch (error) {
    return handleApiError(error);
  }
}
