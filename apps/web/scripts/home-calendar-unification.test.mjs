import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const navigation = fs.readFileSync(new URL("../src/lib/navigation.ts", import.meta.url), "utf8");
const home = fs.readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
const month = fs.readFileSync(new URL("../src/app/home-month-calendar.tsx", import.meta.url), "utf8");
const calendarPage = fs.readFileSync(new URL("../src/app/calendar/page.tsx", import.meta.url), "utf8");
const railPath = new URL("../src/app/home-calendar-rail.tsx", import.meta.url);

test("el menú deja un único acceso de calendario dentro de Escritorio", () => {
  assert.doesNotMatch(navigation, /href: "\/calendar", label: "Calendario"/);
  assert.doesNotMatch(navigation, /groupByLabel\("Calendario"\)/);
});

test("Inicio contiene el calendario mensual y las cinco bandejas operativas", () => {
  assert.match(home, /HomeCalendarRail/);
  assert.doesNotMatch(home, /InicioTabs/);
  assert.doesNotMatch(home, /listTasks/);
  assert.ok(fs.existsSync(railPath), "falta la bandeja lateral unificada");
  const rail = fs.readFileSync(railPath, "utf8");
  for (const label of ["Hoy", "Próximos", "Equipo", "Vencidos", "Historial"]) {
    assert.match(rail, new RegExp(`"${label}"`));
  }
  assert.match(rail, /data-home-calendar-rail/);
  assert.match(rail, /data-calendar-command="complete"/);
});

test("los días y actividades del mes se resuelven dentro de Inicio", () => {
  assert.doesNotMatch(month, /href=\{`\/calendar\?/);
  assert.match(month, /calendarView=/);
  assert.match(month, /selectedDay/);
});

test("los enlaces históricos de Calendario redirigen a Inicio sin afectar CRM", () => {
  assert.match(calendarPage, /if \(!crmMode\)/);
  assert.match(calendarPage, /redirect\(`\/\?/);
  assert.match(calendarPage, /calendarView/);
  assert.match(calendarPage, /crmMode/);
});

