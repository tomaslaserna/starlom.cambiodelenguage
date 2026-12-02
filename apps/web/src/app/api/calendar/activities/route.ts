import { type NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import {
  createCalendarActivity,
  listCalendarActivities,
  type CalendarActivityDraft,
  type CalendarActivityView,
} from "@/lib/calendar-activities";
import { readRequestBody } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const session = await requireApiSession();
    const params = request.nextUrl.searchParams;
    const data = await listCalendarActivities(session, {
      activityId: params.get("activity") || undefined,
      view: (params.get("view") || "upcoming") as CalendarActivityView,
      search: params.get("search") || undefined,
      assigneeProfileId: params.get("assignee") || undefined,
      from: params.get("from") || undefined,
      to: params.get("to") || undefined,
      limit: Number(params.get("limit") || 100),
    });
    return ok({ data });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 32 * 1024);
    const data = await createCalendarActivity(session, body as CalendarActivityDraft);
    return ok({ data }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}

