import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const daily = readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/app/sales-engine/page.tsx", import.meta.url), "utf8");

test("los cuatro indicadores son botones que abren bandejas derivadas de las mismas misiones", () => {
  for (const label of ["Prioridad inmediata", "Recontactos sugeridos", "Presupuestos accionables", "Cartera en observación"]) {
    assert.match(daily, new RegExp(label, "i"));
  }
  assert.match(daily, /missionsForInbox/);
  assert.match(daily, /setActiveInbox/);
  assert.match(daily, /aria-pressed/);
  assert.match(daily, /aria-label=\{`\$\{item\.label\}: \$\{count\}/);
  assert.doesNotMatch(page, /<StatCard/);
});

test("la bandeja explica el origen y conserva el cierre trazable de cada misión", () => {
  assert.match(daily, /Origen:/i);
  assert.match(daily, /Realizada/);
  assert.match(daily, /nextFollowupOn/);
  assert.match(daily, /completeSalesMissionAction/);
  assert.match(daily, /Al día/);
});

test("elegir una pestaña sale del filtro cruzado para evitar combinaciones confusas", () => {
  assert.match(daily, /setActiveInbox\(null\)[\s\S]*setActiveLane/);
  assert.match(daily, /aria-selected={!activeInbox && activeLane === item\.lane}/);
  assert.match(page, /monthSalesTotal=/);
});

test("el Motor carga todas las señales antes de calcular si una bandeja está al día", () => {
  assert.match(page, /getLeadFollowupAgenda\(session,\s*\{\s*limit:\s*null\s*\}\)/);
  assert.match(page, /getPriceListFollowupSignals\(session,\s*\{\s*limit:\s*null\s*\}\)/);
});

test("una misión realizada se reprograma como mínimo para mañana", () => {
  assert.match(page, /minFollowupOn=\{daysFromToday\(1\)\}/);
});

test("los indicadores vacíos conservan estado, cantidad y explicación accesibles", () => {
  assert.match(daily, /aria-describedby=\{`inbox-explanation-\$\{item\.key\}`\}/);
  assert.match(daily, /aria-label=\{`\$\{item\.label\}: \$\{count\}[^`]*\$\{count === 0 \? "Al día"/);
  assert.match(daily, /id=\{`inbox-explanation-\$\{item\.key\}`\}/);
  assert.match(daily, /\{count === 0 \? "Al día" : `\$\{count\} pendientes`\}/);
  assert.match(daily, /\{item\.explanation\}/);
  assert.doesNotMatch(daily, /count === 0 \? "Al día" : item\.explanation/);
});
