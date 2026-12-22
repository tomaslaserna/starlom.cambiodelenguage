import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source = fs.readFileSync(new URL("../src/app/sales-engine/daily-missions.tsx", import.meta.url), "utf8");

test("Motor de Ventas muestra agenda priorizada y backlog sin ocultar el historial", () => {
  assert.match(source, /splitDailyMissionQueue/);
  assert.match(source, /Agenda de hoy/);
  assert.match(source, /Backlog/);
  assert.match(source, /12 acciones como máximo/);
});

test("Motor de Ventas separa seguimientos de prospectos y listas de los presupuestos", () => {
  assert.match(source, /lane: "seguimientos"/);
  assert.match(source, /Seguimientos/);
  assert.match(source, /Prospectos activos y listas enviadas/);
});

test("una misión agrupada explica cuántas oportunidades relacionadas tiene", () => {
  assert.match(source, /relatedCount/);
  assert.match(source, /acciones relacionadas/);
});
