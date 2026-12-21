import { NextResponse } from "next/server";
import { ApiError, handleApiError } from "@/lib/api-response";
import { requirePortalIdentity } from "@/lib/portal-auth";
import { queryWithCompanyContext } from "@/lib/db";
import { uuidParam } from "@/lib/request-body";
import { buildCustomerPaymentReceiptPdf } from "@/lib/customer-payment-receipt";
import { pdfResponse } from "@/lib/pdf/renderer";
import { assertCompanyStoragePath,createSignedStorageUrl,parseStorageObjectReference } from "@/lib/storage";

export const runtime="nodejs";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}) {
  try {
    const identity=await requirePortalIdentity(request);
    const id=uuidParam((await params).id,"Pago");
    const allowed=await queryWithCompanyContext<{receipt_url:string}>(identity.companyId,
      `SELECT receipt_url FROM payments WHERE empresa_id=$1 AND id=$2::uuid AND client_id=ANY($3::uuid[]) AND entity_type IN ('cliente','cobro') AND status='registrado'`,[identity.companyId,id,identity.clientIds],{cache:false});
    if(!allowed.rows.length) throw new ApiError(404,"Pago no disponible en tu cuenta");
    if(new URL(request.url).searchParams.get('attachment')==='1') {
      const ref=parseStorageObjectReference(allowed.rows[0].receipt_url);
      if(!ref)throw new ApiError(404,"Este pago no tiene comprobante bancario adjunto");
      assertCompanyStoragePath(ref.path,identity.companyId);
      const response=NextResponse.redirect(await createSignedStorageUrl(ref.bucket,ref.path,60));
      response.headers.set('Cache-Control','private, no-store');return response;
    }
    return pdfResponse(await buildCustomerPaymentReceiptPdf(identity.companyId,id),false);
  } catch(error){return handleApiError(error);}
}
