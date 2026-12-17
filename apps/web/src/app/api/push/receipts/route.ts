import { handleApiError } from "@/lib/api-response";
import { confirmPushReceipt } from "@/lib/push-notifications";
import { readRequestBody } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readRequestBody(request, 2 * 1024);
    await confirmPushReceipt(body);
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleApiError(error);
  }
}
