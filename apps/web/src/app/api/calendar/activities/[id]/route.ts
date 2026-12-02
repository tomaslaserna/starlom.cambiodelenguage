import { type NextRequest } from "next/server";
import { ApiError, handleApiError, ok } from "@/lib/api-response";
import { updateCalendarActivity, type CalendarActivityCommand } from "@/lib/calendar-activities";
import { readRequestBody, uuidParam } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const body = await readRequestBody(request, 32 * 1024);
    const expectedVersion = Number(body.expectedVersion);
    if (!body.command || typeof body.command !== "object" || Array.isArray(body.command)) {
      throw new ApiError(400, "La accion de calendario es obligatoria");
    }
    const data = await updateCalendarActivity(
      session,
      uuidParam(id, "Actividad"),
      expectedVersion,
      body.command as CalendarActivityCommand,
    );
    return ok({ data });
  } catch (error) {
    return handleApiError(error);
  }
}

