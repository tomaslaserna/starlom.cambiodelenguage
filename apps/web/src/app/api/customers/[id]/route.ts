import { assertCustomerAccess } from "@/lib/customer-access";
import { type NextRequest } from "next/server";
import { handleApiError, ok } from "@/lib/api-response";
import {
  customerInputFromBody,
  getCustomer,
  updateCustomer,
} from "@/lib/catalog-management";
import { readRequestBody, uuidParam } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireApiSession([{ resource: "clientes", action: "ver" }]);
    const { id } = await context.params;
    await assertCustomerAccess(session, id);
    const data = await getCustomer(session.companyId, uuidParam(id, "Cliente"));
    return ok({ data });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const session = await requireApiSession([{ resource: "clientes", action: "editar" }]);
    const { id } = await context.params;
    await assertCustomerAccess(session, id);
    const customerId = uuidParam(id, "Cliente");
    const body = await readRequestBody(request);
    const current = await getCustomer(session.companyId, customerId);
    const data = await updateCustomer(
      session.companyId,
      customerId,
      customerInputFromBody(body, {
        name: current.name,
        businessName: current.businessName,
        taxIdType: current.taxIdType,
        taxId: current.taxId,
        vatCondition: current.vatCondition,
        phone: current.phone,
        address: current.address,
        city: current.city,
        province: current.province,
        priceList: current.priceList,
        receiptType: current.receiptType,
        status: current.status,
        seller: current.seller,
        assignedSeller: current.assignedSeller,
        observation: current.observation,
        businessSegment: current.businessSegment,
        portfolio: current.portfolio,
      }),
    );
    return ok({ data });
  } catch (error) {
    return handleApiError(error);
  }
}
