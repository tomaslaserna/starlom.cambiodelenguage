import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = new URL("../src/", import.meta.url);
function load(path, aliases = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(path, src), "utf8"), {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)((name) => aliases[name] ?? require(name), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}
class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const requestBody = load("lib/request-body.ts", { "@/lib/api-response": { ApiError } });
const session = { companyId: 1, username: "ana", userId: "11111111-1111-4111-8111-111111111111" };
function taskModule(query, calendar = {}) {
  return load("lib/tasks.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/request-body": requestBody,
    "@/lib/calendar-activities": {
      createCalendarActivity: calendar.createCalendarActivity ?? (async () => ({ id: "99999999-9999-4999-8999-999999999999" })),
      updateCalendarActivity: calendar.updateCalendarActivity ?? (async () => undefined),
    },
    "@/lib/db": {
      withCompanyContext: async (companyId, fn) => { assert.equal(companyId, 1); return fn({ query }); },
      queryWithCompanyContext: async (companyId, sql, params) => { assert.equal(companyId, 1); return query(sql, params); },
    },
  });
}

test("asignar una tarea conserva destinatario y recurrencia sin escribir mensajes", async () => {
  const calls = [];
  const drafts = [];
  const tasks = taskModule(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("FROM profiles")) return { rows: [{ id: "22222222-2222-4222-8222-222222222222" }] };
    throw new Error("Unexpected query: " + sql);
  }, { createCalendarActivity: async (_session, draft) => { drafts.push(draft); return { id: "77777777-7777-4777-8777-777777777777" }; } });
  assert.deepEqual(await tasks.createTask(session, { title: "Revisar pedido", assignedTo: "luis", recurrenceType: "semanal", recurrenceDayWeek: 2 }), { id: "77777777-7777-4777-8777-777777777777", type: "assigned" });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [1, "luis"]);
  assert.equal(drafts[0].assigneeProfileId, "22222222-2222-4222-8222-222222222222");
  assert.equal(drafts[0].recurrence.type, "weekly");
  assert.equal(drafts[0].recurrence.dayOfWeek, 2);
});

test("completar una tarea conserva la nota de cierre sin notificaciones internas", async () => {
  const calls = [];
  const transitions = [];
  const taskId = "77777777-7777-4777-8777-777777777777";
  const tasks = taskModule(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("FROM calendar_activities")) return { rows: [{ id: taskId, version: 3, kind: "delegated" }] };
    throw new Error("Unexpected query: " + sql);
  }, { updateCalendarActivity: async (...args) => { transitions.push(args); } });
  assert.deepEqual(await tasks.completeTask(session, taskId, { message: "Controlado" }), { id: taskId, type: "assigned" });
  assert.deepEqual(calls[0].params, [taskId, 1, session.userId]);
  assert.deepEqual(transitions[0].slice(1), [taskId, 3, { type: "complete", note: "Controlado" }]);
  assert.equal(calls.length, 1);
});

test("recordatorios propios conservan su creación y finalización", async () => {
  const taskId = "99999999-9999-4999-8999-999999999999";
  const tasks = taskModule(async (sql) => {
    if (sql.includes("FROM calendar_activities")) return { rows: [{ id: taskId, version: 1, kind: "reminder" }] };
    throw new Error("Unexpected query: " + sql);
  });
  assert.deepEqual(await tasks.createTask(session, { title: "Llamar cliente" }), { id: taskId, type: "personal" });
  assert.deepEqual(await tasks.completeTask(session, taskId, { message: "" }), { id: taskId, type: "personal" });
});

test("un destinatario inexistente no permite crear una tarea", async () => {
  let queries = 0;
  const tasks = taskModule(async () => { queries++; return { rows: [] }; });
  await assert.rejects(tasks.createTask(session, { title: "Revisar", assignedTo: "inexistente" }), (error) => error.status === 404);
  assert.equal(queries, 1);
});

test("calendario obtiene colaboradores sin cargar conversaciones", async () => {
  const tasks = taskModule(async (sql, params) => {
    assert.match(sql, /FROM profiles/);
    assert.match(sql, /ue\.activo = true/);
    assert.deepEqual(params, [1, session.userId]);
    return { rows: [{ usuario: "luis" }, { usuario: "" }] };
  });
  assert.deepEqual(await tasks.listTaskAssignees(session), ["luis"]);
});

test("el pizarrón conserva notas y menciones sin generar mensajes", async () => {
  const calls = [];
  const mentions = load("lib/board-mentions.ts");
  const board = load("lib/board.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/board-mentions": mentions,
    "@/lib/db": { withCompanyContext: async (companyId, fn) => {
      assert.equal(companyId, 1);
      return fn({ query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes("FOR UPDATE")) return { rows: [{ id: "n1" }] };
        if (sql.includes("FROM usuarios")) return { rows: [{ usuario: "luis" }] };
        if (/UPDATE board_notes|DELETE FROM board_note_mentions|INSERT INTO board_note_mentions/.test(sql)) return { rows: [] };
        throw new Error("Unexpected query: " + sql);
      } });
    } },
  });
  await board.updateBoardNote(session, "00000000-0000-0000-0000-000000000001", { text: "Revisar @luis" });
  assert.ok(calls.some(({ sql }) => sql.includes("UPDATE board_notes")));
  assert.ok(calls.some(({ sql, params }) => sql.includes("INSERT INTO board_note_mentions") && params[2] === "luis"));
  assert.ok(calls.every(({ sql }) => !/\bmensajes\b/.test(sql)));
});

test("no quedan rutas, componentes ni consultas de mensajería interna", () => {
  for (const path of ["app/messages/page.tsx", "app/messages/actions.ts", "app/api/messages/route.ts", "lib/messages.ts", "lib/message-attachments.ts", "components/message-notifier.tsx", "components/message-notifications.tsx"]) {
    assert.equal(existsSync(new URL(path, src)), false, path);
  }
  function scan(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) scan(full);
      else if (/\.tsx?$/.test(entry.name)) {
        assert.doesNotMatch(readFileSync(full, "utf8"), /(?:FROM|INTO|UPDATE|JOIN)\s+(?:public\.)?(?:mensajes|mensaje_adjuntos|mensaje_cargas)\b|["'`]\/api\/messages|@\/lib\/messages/, full);
      }
    }
  }
  scan(fileURLToPath(src));
});
