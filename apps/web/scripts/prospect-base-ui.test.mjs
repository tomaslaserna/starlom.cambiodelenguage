import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const componentUrl = new URL("../src/app/sales-engine/prospect-base.tsx", import.meta.url);
const page = readFileSync(new URL("../src/app/sales-engine/page.tsx", import.meta.url), "utf8");
const missions = readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("../src/app/sales-engine/actions.ts", import.meta.url), "utf8");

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
  assert.match(source, /wa\.me/);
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
