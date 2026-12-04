import { ApiError, handleApiError, ok } from '@/lib/api-response';
import { requireApiSession } from '@/lib/route-auth';
import { assertCapturePilot, searchCaptureCustomers } from '@/lib/tirra-capture-access';
import { CaptureError } from '@/lib/tirra-capture-domain';
import { readCapturePreview } from '@/lib/tirra-capture-preview';

export const runtime='nodejs';
export const maxDuration=45;
const noStore = { 'Cache-Control':'private, no-store' };
export async function GET(request: Request) {
  try {
    const session=await requireApiSession([{resource:'clientes',action:'ver'}]);assertCapturePilot(session);
    const response=ok({customers:await searchCaptureCustomers(session,new URL(request.url).searchParams.get('search') ?? '')});
    response.headers.set('Cache-Control',noStore['Cache-Control']);return response;
  } catch(e) { return handleApiError(e); }
}
export async function POST(request: Request) {
  try {
    const session=await requireApiSession([{resource:'clientes',action:'ver'}]);assertCapturePilot(session);
    const output = await readCapturePreview(request);
    const customers=await searchCaptureCustomers(session,output.customerHint);
    const response=ok({preview:output,customers});response.headers.set('Cache-Control','private, no-store');return response;
  } catch(e) { return handleApiError(e instanceof CaptureError ? new ApiError(e.status,e.message) : e); }
}
