import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-response";
import {
  deletePushSubscription,
  getPublicVapidKey,
  listPushSubscriptions,
  savePushSubscription,
  updatePushPreferences,
} from "@/lib/push-notifications";
import { readRequestBody } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await requireApiSession();
    const subscriptions = await listPushSubscriptions(session);
    return NextResponse.json({ ok: true, publicKey: getPublicVapidKey(), subscriptions });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 16 * 1024);
    await savePushSubscription(session, body, request.headers.get("user-agent") ?? "");
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 8 * 1024);
    await updatePushPreferences(session, body);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 8 * 1024);
    await deletePushSubscription(session, body.endpoint);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}

