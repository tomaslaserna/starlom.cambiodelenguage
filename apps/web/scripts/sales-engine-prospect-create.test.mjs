import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("el alta de prospectos permanece dentro del Motor de ventas", () => {
  const page = read("../src/app/sales-engine/page.tsx");
  assert.doesNotMatch(page, /href="\/crm\/leads\?nuevo=1"/);
  assert.match(page, /<CreateProspectButton/);
});

test("el formulario conserva los datos si falla y se cierra sólo después de guardar", () => {
  const form = read("../src/app/sales-engine/create-prospect-button.tsx");
  assert.match(form, /await createSalesEngineProspectAction\(formData\)/);
  assert.match(form, /if \(result\.error\)/);
  assert.match(form, /role="alert"/);
  assert.match(form, /router\.refresh\(\)/);
  assert.doesNotMatch(form, /\/crm\/leads|router\.(push|replace)/);
});

test("el alta reutiliza la asignación del vendedor y valida en el servidor", () => {
  const actions = read("../src/app/sales-engine/actions.ts");
  assert.match(actions, /createSalesEngineProspectAction/);
  assert.match(actions, /leadInputFromBody\(Object\.fromEntries\(formData\.entries\(\)\)\)/);
  assert.match(actions, /await createLead\(session, input\)/);
  assert.match(actions, /input\.nextFollowup <= localDateIso\(\)/);
  assert.match(actions, /revalidatePath\("\/sales-engine"\)/);
});
