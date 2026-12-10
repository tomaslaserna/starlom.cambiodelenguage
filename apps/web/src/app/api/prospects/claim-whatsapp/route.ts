import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api-response";
import { claimProspect, getSharedProspectBase } from "@/lib/prospect-base";
import { CRM_READ_PERMISSION, requireApiSession } from "@/lib/route-auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const prospectKey = url.searchParams.get("key") ?? "";
  try {
    const session = await requireApiSession([CRM_READ_PERMISSION]);
    await claimProspect(session, prospectKey);
    const base = await getSharedProspectBase(session);
    const prospect = base.prospects.find((item) => item.sourceKey === prospectKey || item.sourceKeys.includes(prospectKey));
    if (!prospect?.phone) throw new ApiError(400, "El prospecto no tiene teléfono");
    return NextResponse.redirect(`https://wa.me/${prospect.phone}`);
  } catch (error) {
    const message = error instanceof ApiError ? error.message : "No se pudo asignar el prospecto";
    return NextResponse.redirect(new URL(`/sales-engine?tab=prospectos&prospectError=${encodeURIComponent(message)}`, url.origin));
  }
}
