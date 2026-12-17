import { handleApiError } from "@/lib/api-response";
import { sendTestPushNotification } from "@/lib/push-notification-dispatcher";
import { readRequestBody } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 4 * 1024) as { endpoint?: unknown };
    await sendTestPushNotification({
      companyId: session.companyId,
      userId: session.userId,
      endpoint: String(body.endpoint ?? ""),
    });
    return Response.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
