import { ApiError, handleApiError, ok } from '@/lib/api-response';
import { requireApiSession } from '@/lib/route-auth';
import { assertCapturePilot } from '@/lib/tirra-capture-access';
import { assertCustomerAccess } from '@/lib/customer-access';
import { withCompanyContext, clearReadQueryCache } from '@/lib/db';
import { CaptureError, parseCaptureConfirmation } from '@/lib/tirra-capture-domain';
import { appendCapturedNote } from '@/lib/tirra-capture-core';
import { localDateIso } from '@/lib/timezone';

export const runtime='nodejs';
export async function POST(request: Request) {
  try {
    const session=await requireApiSession([{resource:'clientes',action:'editar'}]);assertCapturePilot(session);
    if(Number(request.headers.get('content-length'))>20000)throw new ApiError(413,'La nota es demasiado grande.');
    let body: unknown;try{body=await request.json();}catch{throw new ApiError(400,'La nota no tiene un formato válido.');}
    const input=parseCaptureConfirmation(body);await assertCustomerAccess(session,input.customerId);
    const result=await withCompanyContext(session.companyId,tx=>appendCapturedNote(tx,session,input,localDateIso()));
    clearReadQueryCache();const response=ok({result,href:`/customers/${result.customerId}`});
    response.headers.set('Cache-Control','private, no-store');return response;
  }catch(e){return handleApiError(e instanceof CaptureError ? new ApiError(e.status,e.message) : e);}
}
