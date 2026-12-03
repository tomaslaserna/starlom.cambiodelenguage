import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workspaceUrl = new URL("../src/app/calendar/calendar-workspace.tsx", import.meta.url);
const pageUrl = new URL("../src/app/calendar/page.tsx", import.meta.url);
const crmUrl = new URL("../src/app/crm/calendario/page.tsx", import.meta.url);

test("calendar page validates URL views and defaults to today with agenda mode", () => {
  const page = readFileSync(pageUrl, "utf8");
  assert.match(page, /today/);
  assert.match(page, /upcoming/);
  assert.match(page, /team/);
  assert.match(page, /overdue/);
  assert.match(page, /history/);
  assert.match(page, /agenda/);
  assert.match(page, /searchParams/);
  assert.match(page, /listCalendarActivities/);
  assert.match(page, /activityId: single\(params\.activity\)/);
  assert.match(page, /focusActivityId=\{single\(params\.activity\)\}/);
  assert.match(page, /key=\{`\$\{view\}:\$\{mode\}:\$\{single\(params\.activity\) \?\? ""\}`\}/);
});

test("workspace distinguishes activity kinds and groups items without a scheduled hour", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  for (const value of ["Personal", "Delegada", "Sistema", "Sin horario"]) {
    assert.match(source, new RegExp(value));
  }
  assert.match(source, /withoutTime/);
});

test("team access is permission-gated and overdue work always offers a decision", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  assert.match(source, /canViewTeam/);
  for (const action of ["Completar", "Reprogramar", "Cancelar", "Reasignar"]) {
    assert.match(source, new RegExp(action));
  }
});

test("active cards expose their primary lifecycle actions on desktop and focus deep-links", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  for (const action of ["Iniciar", "Completar", "Posponer", "Esperando"]) {
    assert.match(source, new RegExp(action));
  }
  assert.match(source, /hidden[^"\n]*sm:flex/);
  assert.match(source, /id=\{`activity-\$\{activity\.id\}`\}/);
  assert.match(source, /focusActivityId === activity\.id/);
});

test("upcoming supports agenda week and month without drag-only interactions", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  for (const mode of ["Agenda", "Semana", "Mes"]) assert.match(source, new RegExp(mode));
  assert.match(source, /starlim:calendar-open/);
  assert.match(source, /detail:\s*\{\s*date/);
  assert.doesNotMatch(source, /onDrag|draggable/);
});

test("week and month preserve an anchor and expose previous next navigation", () => {
  const page = readFileSync(new URL("../src/app/calendar/page.tsx", import.meta.url), "utf8");
  const workspace = readFileSync(workspaceUrl, "utf8");
  assert.match(page, /anchor/);
  assert.match(workspace, /calendarPeriod/);
  assert.match(workspace, /shiftCalendarAnchor/);
  assert.match(workspace, /Anterior/);
  assert.match(workspace, /Siguiente/);
  assert.match(page, /calendarPeriod/);
  assert.match(page, /period\.start/);
  assert.match(page, /period\.end/);
});

test("calendar refresh preserves the exact active query and listens for new activities", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  assert.match(source, /refreshQuery/);
  assert.match(source, /starlim:calendar-refresh/);
  assert.match(source, /await refresh\(\)/);
});

test("activity actions use an ERP panel and permission-aware controls instead of browser prompts", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  assert.doesNotMatch(source, /window\.prompt/);
  assert.match(source, /actionMode/);
  assert.match(source, /canManage/);
  assert.match(source, /Posponer 15 min/);
  assert.match(source, /Editar actividad/);
  assert.match(source, /Posponer hasta mañana/);
});

test("workspace exposes useful counters filters and direct activity links", () => {
  const source = readFileSync(workspaceUrl, "utf8");
  assert.match(source, /Actividades visibles/);
  assert.match(source, /Urgentes/);
  assert.match(source, /name="search"/);
  assert.match(source, /name="assignee"/);
  assert.match(source, /activityHref/);
});

test("empty states open quick capture and CRM reuses the same workspace", () => {
  const workspace = readFileSync(workspaceUrl, "utf8");
  const crm = readFileSync(crmUrl, "utf8");
  assert.match(workspace, /\+ Agendar/);
  assert.match(crm, /CalendarPage/);
  assert.match(crm, /searchParams/);
  assert.match(crm, /crmMode/);
});
