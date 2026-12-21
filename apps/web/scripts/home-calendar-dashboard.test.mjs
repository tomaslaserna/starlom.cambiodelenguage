import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("Inicio prioriza métricas, calendario mensual y detalle operativo", () => {
  const home = read("src/app/page.tsx");
  const calendar = read("src/app/home-month-calendar.tsx");

  assert.match(home, /label="Para hoy"/);
  assert.match(home, /label="Vencidas"/);
  assert.match(home, /label="Pendientes para vos"/);
  assert.match(home, /label="Delegadas abiertas"/);
  assert.match(home, /<HomeMonthCalendar/);
  assert.match(home, /listCalendarActivities/);
  assert.match(home, /view: "overdue"/);
  assert.match(home, /todayVisible/);
  assert.match(home, /activity\.dueAt \|\| activity\.remindAt \|\| activity\.startsAt/);
  assert.match(home, /HomeCalendarRail/);
  assert.match(home, /DetailedAgenda/);
  assert.match(home, /searchParams/);
  assert.doesNotMatch(home, /Accesos rápidos|ButtonLink|sessionAllows|Pizarr[oó]n|boardNotes|listBoardNotes/);

  assert.match(calendar, /calendarPeriod\("month", anchor\)/);
  assert.match(calendar, /shiftCalendarAnchor\("month", anchor, -1\)/);
  assert.match(calendar, /shiftCalendarAnchor\("month", anchor, 1\)/);
  assert.match(calendar, /grid-cols-7/);
  assert.match(calendar, /overflow-x-auto/);
  assert.match(calendar, /data-mobile-month-grid/);
  assert.match(calendar, /data-mobile-month-agenda/);
  assert.match(calendar, /rows\.slice\(0, 3\)/);
  assert.match(calendar, /\+\{rows\.length - 3\} más/);
  assert.match(calendar, /calendarView=/);
  assert.doesNotMatch(calendar, /\/calendar\?/);
});
test("Pizarrón queda retirado del código activo sin tocar migraciones históricas", () => {
  for (const path of [
    "src/app/pizarron-board.tsx",
    "src/app/api/board/notes/route.ts",
    "src/app/api/board/notes/[id]/route.ts",
    "src/lib/board.ts",
    "src/lib/board-mentions.ts",
  ]) {
    assert.equal(existsSync(new URL(path, root)), false, path);
  }

  const supervisor = read("src/lib/supervisor-lab/dot-data.ts");
  assert.doesNotMatch(supervisor, /board_notes|board_note_mentions/);
  const historicalMigrations = readdirSync(new URL("../../supabase/migrations/", root));
  assert.ok(historicalMigrations.some((name) => name.includes("board_notes")));
});
