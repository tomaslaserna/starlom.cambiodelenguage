import { type NextRequest } from "next/server";
import { ApiError, handleApiError, ok } from "@/lib/api-response";
import { parseCalendarCapture } from "@/lib/calendar-quick-capture";
import { queryWithCompanyContext } from "@/lib/db";
import { readRequestBody, textField } from "@/lib/request-body";
import { requireApiSession } from "@/lib/route-auth";
import { BUSINESS_TIME_ZONE } from "@/lib/timezone";

export const runtime = "nodejs";

type AssigneeRow = { id: string; name: string; username: string };
type EntityRow = { id: string; name: string; type: string };

export async function POST(request: NextRequest) {
  try {
    const session = await requireApiSession();
    const body = await readRequestBody(request, 4 * 1024);
    const text = textField(body, "text");
    if (text.length > 500) throw new ApiError(400, "La captura rapida no puede superar 500 caracteres");

    const [assignees, entities] = await Promise.all([
      queryWithCompanyContext<AssigneeRow>(
        session.companyId,
        `SELECT p.id::text, COALESCE(NULLIF(p.full_name, ''), p.username, p.email) AS name,
                COALESCE(NULLIF(p.username, ''), p.email) AS username
         FROM profiles p
         JOIN usuario_empresa ue ON ue.id_usuario = p.id
         WHERE ue.empresa_id = $1 AND ue.activo = true AND p.active = true
         ORDER BY name`,
        [session.companyId],
        { cache: false },
      ),
      queryWithCompanyContext<EntityRow>(
        session.companyId,
        `SELECT c.id::text AS id, c.display_name AS name, 'customer'::text AS type
         FROM clients c
         WHERE c.empresa_id = $1 AND c.active = true
         UNION ALL
         SELECT l.id::text AS id, l.name, 'lead'::text AS type
         FROM crm_leads l
         WHERE l.empresa_id = $1 AND l.stage IN ('nuevo', 'contactado', 'interesado')
         ORDER BY name`,
        [session.companyId],
        { cache: false },
      ),
    ]);

    const parsed = parseCalendarCapture(text, {
      now: new Date(),
      timeZone: BUSINESS_TIME_ZONE,
      assignees: assignees.rows,
      entities: entities.rows,
    });
    const data = {
      ...parsed,
      availableAssignees: assignees.rows,
      availableEntities: entities.rows,
    };
    return ok({ data });
  } catch (error) {
    return handleApiError(error);
  }
}
