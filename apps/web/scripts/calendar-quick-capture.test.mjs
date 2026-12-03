import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadParser() {
  const source = readFileSync(new URL("../src/lib/calendar-quick-capture.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const context = {
  now: "2026-12-02T15:00:00.000Z", // miércoles 12:00 en Córdoba
  timeZone: "America/Argentina/Cordoba",
  assignees: [
    { id: "11111111-1111-4111-8111-111111111111", name: "Lucas Pérez", username: "lucas" },
  ],
  entities: [],
};

test("quick capture interprets mañana 10 hs in Argentina local time", () => {
  const { parseCalendarCapture } = loadParser();
  const proposal = parseCalendarCapture("Llamar a Italy mañana 10 hs", context);
  assert.equal(proposal.title, "Llamar a Italy");
  assert.equal(proposal.startsAt, "2026-12-03T13:00:00.000Z");
  assert.equal(proposal.confidence, "high");
});

test("quick capture interprets weekday, relative minutes and weekly recurrence", () => {
  const { parseCalendarCapture } = loadParser();
  assert.equal(
    parseCalendarCapture("Controlar caja el viernes a las 14:30", context).startsAt,
    "2026-12-04T17:30:00.000Z",
  );
  assert.equal(
    parseCalendarCapture("Revisar transferencia en 15 minutos", context).startsAt,
    "2026-12-02T15:15:00.000Z",
  );
  const weekly = parseCalendarCapture("Reunión todos los lunes 9 hs", context);
  assert.equal(weekly.startsAt, "2026-12-07T12:00:00.000Z");
  assert.deepEqual(weekly.recurrence, { type: "weekly", dayOfWeek: 1, time: "09:00" });
  assert.equal(weekly.title, "Reunión");
});

test("quick capture understands today, day after tomorrow, one hour and numeric dates", () => {
  const { parseCalendarCapture } = loadParser();
  assert.equal(
    parseCalendarCapture("Cobrar a Rauss hoy 16 hs", context).startsAt,
    "2026-12-02T19:00:00.000Z",
  );
  assert.equal(
    parseCalendarCapture("Revisar depósito pasado mañana 8:30", context).startsAt,
    "2026-12-04T11:30:00.000Z",
  );
  assert.equal(
    parseCalendarCapture("Llamar a Lucas en una hora", context).startsAt,
    "2026-12-02T16:00:00.000Z",
  );
  assert.equal(
    parseCalendarCapture("Controlar entrega el 15/12/2026 11 hs", context).startsAt,
    "2026-12-15T14:00:00.000Z",
  );
});

test("manual recurrence selection overrides a parser proposal without recurrence", () => {
  const { resolveCalendarRecurrence } = loadParser();
  assert.deepEqual(
    resolveCalendarRecurrence("weekly", { type: "none" }, "2026-12-03T13:00:00.000Z", "America/Argentina/Cordoba"),
    { type: "weekly", dayOfWeek: 4, time: "10:00" },
  );
  assert.deepEqual(
    resolveCalendarRecurrence("monthly", { type: "none" }, "2026-12-31T12:00:00.000Z", "America/Argentina/Cordoba"),
    { type: "monthly", dayOfMonth: 31, time: "09:00" },
  );
});

test("quick capture proposes an active assignee without persisting anything", () => {
  const { parseCalendarCapture } = loadParser();
  const proposal = parseCalendarCapture("Preparar pedido mañana 11 hs asignar a Lucas", context);
  assert.equal(proposal.assigneeCandidates.length, 1);
  assert.equal(proposal.assigneeCandidates[0].id, context.assignees[0].id);
  assert.equal(proposal.title, "Preparar pedido");
  assert.equal(proposal.persisted, undefined);
});

test("duplicate employee or customer names remain visible choices", () => {
  const { parseCalendarCapture } = loadParser();
  const ambiguousContext = {
    ...context,
    assignees: [
      ...context.assignees,
      { id: "22222222-2222-4222-8222-222222222222", name: "Lucas Gómez", username: "lucas.g" },
    ],
    entities: [
      { type: "customer", id: "10", name: "Italy" },
      { type: "lead", id: "20", name: "Italy" },
    ],
  };
  const proposal = parseCalendarCapture("Llamar a Italy mañana 10 hs asignar a Lucas", ambiguousContext);
  assert.equal(proposal.confidence, "needs_confirmation");
  assert.equal(proposal.assigneeCandidates.length, 2);
  assert.equal(proposal.entityCandidates.length, 2);
  assert.ok(proposal.issues.includes("assignee_ambiguous"));
  assert.ok(proposal.issues.includes("entity_ambiguous"));
  assert.equal(proposal.persisted, undefined);
});

test("missing schedule and malformed or empty input require confirmation", () => {
  const { parseCalendarCapture } = loadParser();
  const noDate = parseCalendarCapture("Llamar a Italy", context);
  assert.equal(noDate.startsAt, null);
  assert.ok(noDate.issues.includes("schedule_missing"));
  assert.equal(noDate.confidence, "needs_confirmation");

  const empty = parseCalendarCapture("   ", context);
  assert.equal(empty.title, "");
  assert.ok(empty.issues.includes("empty_input"));

  const malformed = parseCalendarCapture("Revisar el viernes a las 29:90", context);
  assert.ok(malformed.issues.includes("schedule_invalid"));
  assert.equal(malformed.confidence, "needs_confirmation");
});

test("capture API is parse-only, authenticated, length-capped and company-scoped", () => {
  const route = readFileSync(new URL("../src/app/api/calendar/capture/route.ts", import.meta.url), "utf8");
  assert.match(route, /requireApiSession\(/);
  assert.match(route, /500/);
  assert.match(route, /parseCalendarCapture\(/);
  assert.match(route, /usuario_empresa/);
  assert.match(route, /empresa_id = \$1/);
  assert.match(route, /availableAssignees/);
  assert.match(route, /availableEntities/);
  assert.doesNotMatch(route, /createCalendarActivity|INSERT INTO calendar_activities/);
});
