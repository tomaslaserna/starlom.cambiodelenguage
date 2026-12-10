import { type NextRequest, NextResponse } from "next/server";
import { normalizeRole } from "@/lib/auth";
import { ApiError, handleApiError } from "@/lib/api-response";
import { CRM_READ_PERMISSION, requireApiSession } from "@/lib/route-auth";
import { getSalesRaceSnapshot, updateSalesRaceGoal } from "@/lib/sales-race";

export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

function periodFrom(request: NextRequest) {
  const value = request.nextUrl.searchParams.get("period");
  if (value && !/^\d{4}-\d{2}$/.test(value)) throw new ApiError(400, "Periodo invalido");
  return value;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireApiSession([CRM_READ_PERMISSION]);
    const snapshot = await getSalesRaceSnapshot(session.companyId, periodFrom(request));
    return NextResponse.json({ ok: true, snapshot }, { headers: noStore });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin) throw new ApiError(403, "Origen invalido");
    const session = await requireApiSession([CRM_READ_PERMISSION]);
    if (normalizeRole(session.role) !== "administrador") throw new ApiError(403, "Solo administracion puede cambiar la meta");
    const body = await request.json() as { goal?: unknown; period?: unknown };
    const goal = Number(body.goal);
    if (!Number.isFinite(goal) || goal < 0 || goal > 1_000_000_000_000) throw new ApiError(400, "Meta invalida");
    if (body.period != null && (typeof body.period !== "string" || !/^\d{4}-\d{2}$/.test(body.period))) {
      throw new ApiError(400, "Periodo invalido");
    }
    const snapshot = await updateSalesRaceGoal(session.companyId, session.userId, goal, body.period as string | undefined);
    return NextResponse.json({ ok: true, snapshot }, { headers: noStore });
  } catch (error) {
    return handleApiError(error);
  }
}
