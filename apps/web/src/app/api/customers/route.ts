import { assignNewCustomer, customerAccessIds } from "@/lib/customer-access";
import { NextResponse, type NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import { listCustomers } from "@/lib/catalog";
import {
  createCustomer,
  customerInputFromBody,
} from "@/lib/catalog-management";
import { readRequestBody } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const session = await requireApiSession([{ resource: "clientes", action: "ver" }]);
  const accessIds = await customerAccessIds(session);
    const searchParams = request.nextUrl.searchParams;
    const result = await listCustomers({
      companyId: session.companyId,
      customerIds: accessIds,
      query: searchParams.get("q"),
      page: searchParams.get("page"),
      pageSize: searchParams.get("pageSize"),
      portfolio: searchParams.get("portfolio"),
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireApiSession([{ resource: "clientes", action: "crear" }]);
    const body = await readRequestBody(request);
    const data = await createCustomer(session.companyId, await assignNewCustomer(session, customerInputFromBody(body)));
    return ok({ data }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
