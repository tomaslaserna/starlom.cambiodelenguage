import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  new URL("../../../supabase/migrations/20261022155028_sales_mission_completion_cycles.sql", import.meta.url),
  "utf8",
);
const source = readFileSync(new URL("../src/lib/sales-missions.ts", import.meta.url), "utf8");
const actions = readFileSync(new URL("../src/app/sales-engine/actions.ts", import.meta.url), "utf8");
const missions = readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");
const dismissalMigrationUrl = new URL(
  "../../../supabase/migrations/20261201000100_sales_mission_dismissal_reasons.sql",
  import.meta.url,
);
const dismissalMigration = existsSync(dismissalMigrationUrl) ? readFileSync(dismissalMigrationUrl, "utf8") : "";
const resolutionModuleUrl = new URL("../src/lib/sales-mission-resolution.ts", import.meta.url);

test("las misiones guardan un historial multiempresa y su próxima fecha", () => {
  assert.match(migration, /CREATE TABLE public\.sales_mission_completions/);
  assert.match(migration, /completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW\(\)/);
  assert.match(migration, /next_followup_on DATE NOT NULL/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /TO starlim_app/);
  assert.match(migration, /empresa_id = NULLIF\(current_setting\('app\.current_empresa_id'/);
});

test("marcar realizada exige casilla, registra operador y reprograma siete días por defecto", () => {
  assert.match(actions, /formData\.get\("completed"\) !== "yes"/);
  assert.match(actions, /completeSalesMission\(session/);
  assert.match(missions, /name="completed" required type="checkbox"/);
  assert.match(missions, /Volver a sugerir/);
  assert.match(missions, /name="nextFollowupOn" required type="date"/);
  assert.match(source, /seller_id, mission_key, mission_kind/);
  assert.match(source, /UPDATE crm_leads[\s\S]*next_followup/);
  assert.match(source, /UPDATE price_list_shares[\s\S]*follow_up_on/);
});

test("el servidor rechaza reprogramar una misión para hoy", () => {
  assert.match(source, /minimumFollowupDate/);
  assert.match(source, /input\.nextFollowupOn < minimumFollowupDate\(today\)/);
  assert.match(source, /a partir de mañana/i);
});

test("el estado registra si hubo una compra posterior al cierre", () => {
  assert.match(source, /s\.created_at > latest\.completed_at/);
  assert.match(source, /purchase_after_completion/);
  assert.match(source, /normalizedOrderStatusSql\("s"\)/);
  assert.match(source, /<> 'cancelado'/);
});

test("la eliminación registra un motivo auditable sin borrar el cliente", () => {
  assert.match(dismissalMigration, /ADD COLUMN resolution TEXT NOT NULL DEFAULT 'completed'/);
  assert.match(dismissalMigration, /completed.*already_customer.*service_rejected/s);
  assert.match(source, /export type \{[^}]*SalesMissionResolution/);
  assert.match(source, /dismissCustomerRecontact/);
  assert.match(source, /mission_kind = 'cliente'/);
  assert.match(source, /seller_id = \$2::uuid[\s\S]*mission_kind <> 'cliente'/);
  assert.doesNotMatch(source, /DELETE FROM (clients|sales_mission_completions)/);
});

test("el ritmo de revisión usa 30 días sin historial y limita extremos entre 7 y 90", async () => {
  assert.equal(existsSync(resolutionModuleUrl), true, "falta el dominio puro de resolución de misiones");
  if (!existsSync(resolutionModuleUrl)) return;
  const { customerRecontactReviewDays } = await import(resolutionModuleUrl.href);
  assert.equal(customerRecontactReviewDays([]), 30);
  assert.equal(customerRecontactReviewDays(["2026-10-01"]), 30);
  assert.equal(customerRecontactReviewDays(["2026-10-01", "2026-10-02", "2026-10-03"]), 7);
  assert.equal(customerRecontactReviewDays(["2026-01-01", "2026-05-01", "2026-09-01"]), 90);
});

test("la acción acepta únicamente los dos motivos aprobados para clientes", () => {
  assert.match(actions, /dismissCustomerRecontactAction/);
  assert.match(actions, /already_customer/);
  assert.match(actions, /service_rejected/);
  assert.match(actions, /dismissCustomerRecontact\(session/);
  assert.match(actions, /Tipo de eliminación inválido/);
  assert.match(actions, /catch \(error\)[\s\S]*error instanceof ApiError[\s\S]*return \{ error: error\.message \}/);
});

test("las misiones de cliente concentran sus acciones en un menú y permiten eliminar el recontacto", () => {
  assert.match(missions, /dismissCustomerRecontactAction/);
  assert.match(missions, /mission\.kind === "cliente"/);
  assert.match(missions, /aria-haspopup="menu"/);
  assert.match(missions, /Más acciones para/);
  assert.match(missions, /Ficha 360°/);
  assert.match(missions, /Eliminar recontacto/);
  assert.match(missions, /El cliente ya nos compra/);
  assert.match(missions, /El cliente rechazó el servicio/);
  assert.match(missions, /value="already_customer"/);
  assert.match(missions, /value="service_rejected"/);
  assert.match(missions, /mission\.phone \?/);
  assert.match(missions, /await dismissCustomerRecontactAction\(formData\)[\s\S]*result\.error[\s\S]*setDismissMission\(null\)/);
  assert.match(missions, /role="alert"/);
  assert.doesNotMatch(missions, /onSubmit=\{\(\) => setDismissMission\(null\)\}/);
});

test("los presupuestos permiten cerrar su recontacto sin borrar el documento", () => {
  assert.match(source, /dismissQuoteRecontact/);
  assert.match(source, /mission_kind, entity_id[\s\S]*'presupuesto'/);
  assert.match(source, /resolution[\s\S]*service_rejected/);
  assert.doesNotMatch(source, /DELETE FROM quotes/);
  assert.match(actions, /dismissQuoteRecontactAction/);
  assert.match(missions, /mission\.kind === "presupuesto"/);
  assert.match(missions, /El cliente rechazó el presupuesto/);
  assert.match(missions, /Eliminar recontacto/);
});

test("un administrador puede reprogramar cualquier presupuesto visible sin que la acción derribe la página", () => {
  assert.match(source, /if \(input\.kind === "presupuesto"\)[\s\S]*lockAccessibleQuote\(client, session, input\.entityId, accessNames\)/);
  assert.doesNotMatch(
    source,
    /if \(input\.kind === "presupuesto"\)[\s\S]*\(\$4::uuid\[\] IS NULL AND \(seller_id = \$3::uuid OR visible_to_all = true\)\)/,
  );
  assert.match(actions, /completeSalesMissionAction\(formData: FormData\): Promise<\{ error\?: string \}>/);
  assert.match(actions, /No se pudo reprogramar la misión/);
  assert.match(missions, /submitMissionCompletion/);
  assert.match(missions, /No se pudo guardar el recontacto/);
  assert.match(missions, /role="alert"/);
});

test("la confirmación del presupuesto describe el rechazo definitivo", () => {
  assert.match(missions, /Rechazar presupuesto/);
  assert.match(missions, /El presupuesto pasará a Rechazado de forma definitiva/);
  assert.match(missions, /El documento y su historial seguirán disponibles en Presupuestos/);
  assert.match(missions, /Confirmar rechazo/);
  assert.doesNotMatch(missions, /Se elimina únicamente el recontacto/);
});
