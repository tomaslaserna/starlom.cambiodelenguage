import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const componentUrl = new URL("../src/app/sales-engine/prospect-base.tsx", import.meta.url);
const page = readFileSync(new URL("../src/app/sales-engine/page.tsx", import.meta.url), "utf8");
const missions = readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../src/app/sales-engine/actions.ts", import.meta.url), "utf8");
const whatsappRouteUrl = new URL("../src/app/api/prospects/claim-whatsapp/route.ts", import.meta.url);

test("Motor de ventas exposes Base prospectos beside the existing mission lanes", () => {
  assert.equal(existsSync(componentUrl), true, "prospect-base.tsx must exist");
  assert.match(missions, /Base prospectos/);
  assert.match(missions, /lane:\s*"prospectos"/);
  assert.match(page, /getSharedProspectBase/);
  assert.match(page, /prospectBase=/);
});

test("prospect base shows requested fields, filters and direct WhatsApp", () => {
  const source = readFileSync(componentUrl, "utf8");
  for (const label of ["Nombre", "Teléfono", "Email", "Rubro", "Presupuestos", "Observaciones", "Contactado"]) {
    assert.match(source, new RegExp(label, "i"));
  }
  assert.match(source, /claim-whatsapp/);
  assert.match(source, /Nunca compró/);
  assert.match(source, /Quién lo contactó/);
  assert.match(source, /pendingCount/);
});

test("server actions authorize, validate and revalidate the sales engine", () => {
  for (const action of ["markProspectContactedAction", "updateProspectNotesAction", "excludeProspectAction"]) {
    assert.match(actions, new RegExp(`export async function ${action}`));
  }
  assert.match(actions, /requireApiSession/);
  assert.match(actions, /revalidatePath\("\/sales-engine"\)/);
  assert.match(actions, /service_rejected/);
  assert.match(actions, /already_customer/);
});

test("prospects can be filtered, claimed by WhatsApp and transferred to an eligible seller", () => {
  const source = readFileSync(componentUrl, "utf8");
  assert.match(source, /Prospectos propios/);
  assert.match(source, /Sin asignar/);
  assert.match(source, /transferProspectAction/);
  assert.match(source, /\/api\/prospects\/claim-whatsapp/);
  assert.equal(existsSync(whatsappRouteUrl), true, "claim WhatsApp route must exist");
  const route = readFileSync(whatsappRouteUrl, "utf8");
  assert.match(route, /claimProspect/);
  assert.match(route, /wa\.me/);
  assert.match(route, /NextResponse\.redirect/);
});
