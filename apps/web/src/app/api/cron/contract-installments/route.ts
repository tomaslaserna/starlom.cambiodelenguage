import { contractAutomationActor } from "@/lib/administration-calendar-signals";
import { runDailyContractMaterialization } from "@/lib/administration-contracts";
import { administrationSchema } from "@/lib/administration-schema";
import { getDbPool, withCompanyContext } from "@/lib/db";
import { envValue } from "@/lib/env";
import { localDateIso } from "@/lib/timezone";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = envValue("CRON_SECRET");
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`)
    return new Response("Unauthorized", { status: 401 });
  const today = localDateIso();
  const { rows } = await getDbPool().query<{ id: string }>("SELECT id FROM empresas WHERE activa ORDER BY id");
  let created = 0, failed = 0, blocked = 0;
  for (const row of rows) {
    const companyId = Number(row.id);
    try {
      const result = await withCompanyContext(companyId, async tx => {
        if (!(await administrationSchema(tx)).contracts) return null;
        const active = await tx.query("SELECT 1 FROM admin_contracts WHERE empresa_id=$1 AND status IN ('active','completed') LIMIT 1", [companyId]);
        if (!active.rows.length) return null;
        // The profile FK requires a real tenant user. The audit receipt explicitly
        // distinguishes automatic generation from an interactive page refresh.
        const actor = await contractAutomationActor(tx, companyId);
        if (!actor) throw Error("No hay un responsable activo de Obligaciones");
        return runDailyContractMaterialization(tx, companyId, actor, today);
      });
      created += result?.created ?? 0;
      blocked += result?.blocked?.length ?? 0;
    } catch (error) {
      failed++;
      console.error("[Administration] Contract generation failed", { companyId, error });
    }
  }
  return Response.json({ created, blocked, failed }, { status: failed ? 500 : 200 });
}
