import { dispatchDuePushNotifications } from "@/lib/push-notification-dispatcher";
import { envValue } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = envValue("CRON_SECRET");
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  try {
    return Response.json({ ok: true, ...(await dispatchDuePushNotifications()) });
  } catch (error) {
    console.error("[Starlim push] Scheduled dispatch failed", error);
    return Response.json({ ok: false, error: "No se pudieron enviar las notificaciones" }, { status: 500 });
  }
}

