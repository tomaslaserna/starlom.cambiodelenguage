import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function loadDomain(client) {
  const source = readFileSync(new URL("../src/lib/calendar-activities.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "@/lib/administration-calendar-signals": { listAdministrationCalendarSignals: async () => [] },
    "@/lib/api-response": { ApiError },
    "@/lib/db": { queryWithCompanyContext: async () => ({ rows: [] }), withCompanyContext: async (_companyId, callback) => callback(client) },
    "@/lib/timezone": { BUSINESS_TIME_ZONE: "America/Argentina/Cordoba" },
  };
  Function("require", "module", "exports", compiled)((name) => aliases[name] ?? require(name), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const session = {
  userId: "00000000-0000-4000-8000-000000000001",
  username: "augusto",
  role: "administrador",
  companyId: 7,
};
const activityId = "10000000-0000-4000-8000-000000000001";

test("monthly recurrence clamps day 31 to the next valid month without skipping", () => {
  const domain = loadDomain({ query: async () => ({ rows: [] }) });
  assert.equal(
    domain.nextCalendarOccurrence(
      "2027-01-31T12:00:00.000Z",
      { type: "monthly", interval: 1, dayOfMonth: 31, time: "09:00" },
      "America/Argentina/Cordoba",
    ),
    "2027-02-28T12:00:00.000Z",
  );
  assert.equal(
    domain.nextCalendarOccurrence(
      "2028-01-31T12:00:00.000Z",
      { type: "monthly", interval: 1, dayOfMonth: 31, time: "09:00" },
      "America/Argentina/Cordoba",
    ),
    "2028-02-29T12:00:00.000Z",
  );
});

function row(overrides = {}) {
  return {
    id: activityId,
    empresa_id: 7,
    creator_profile_id: session.userId,
    owner_profile_id: session.userId,
    assignee_profile_id: null,
    kind: "reminder",
    workflow_status: "planned",
    priority: "normal",
    title: "Cobrar a Italy",
    description: "",
    starts_at: "2026-12-03T13:00:00Z",
    due_at: "2026-12-03T13:00:00Z",
    remind_at: "2026-12-03T12:45:00Z",
    recurrence: { type: "none" },
    entity_type: "customer",
    entity_id: "99",
    requires_completion_note: false,
    completion_note: null,
    completed_at: null,
    cancellation_reason: null,
    cancelled_at: null,
    version: 3,
    created_at: "2026-12-02T12:00:00Z",
    updated_at: "2026-12-02T12:00:00Z",
    ...overrides,
  };
}

test("lifecycle commands use optimistic versioning and never replay stale intent", async () => {
  let current = row();
  let eventCount = 1; // created event
  const client = {
    async query(sql) {
      if (/SELECT \*/.test(sql)) return { rows: [{ ...current }] };
      if (/SET remind_at/.test(sql)) {
        current = { ...current, remind_at: "2099-12-03T12:00:00Z", version: current.version + 1 };
        return { rows: [{ ...current }] };
      }
      if (/INSERT INTO calendar_activity_events/.test(sql)) { eventCount += 1; return { rows: [] }; }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const domain = loadDomain(client);
  await domain.updateCalendarActivity(session, activityId, 3, { type: "snooze", until: "2099-12-03T12:00:00Z" });
  await assert.rejects(
    domain.updateCalendarActivity(session, activityId, 3, { type: "complete", note: "Listo" }),
    (error) => error.status === 409,
  );
  assert.equal(eventCount, 2);
});

test("completion notes and cancellation reasons are enforced before writes", async () => {
  let writes = 0;
  const client = {
    async query(sql) {
      if (/SELECT \*/.test(sql)) return { rows: [row({ requires_completion_note: true })] };
      writes += 1;
      return { rows: [] };
    },
  };
  const domain = loadDomain(client);
  await assert.rejects(domain.updateCalendarActivity(session, activityId, 3, { type: "complete", note: "" }), /nota de cierre/i);
  await assert.rejects(domain.updateCalendarActivity(session, activityId, 3, { type: "cancel", reason: "" }), /motivo/i);
  assert.equal(writes, 0);
});

test("waiting and snooze require a future follow-up, and reassignment validates active membership", async () => {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/SELECT \*/.test(sql)) return { rows: [row()] };
      if (/FROM profiles p/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const domain = loadDomain(client);
  await assert.rejects(domain.updateCalendarActivity(session, activityId, 3, { type: "wait", followUpAt: "2020-01-01T00:00:00Z" }), /futura/i);
  await assert.rejects(domain.updateCalendarActivity(session, activityId, 3, { type: "snooze", until: "2020-01-01T00:00:00Z" }), /futura/i);
  await assert.rejects(domain.updateCalendarActivity(session, activityId, 3, { type: "reassign", assigneeProfileId: "00000000-0000-4000-8000-000000000002" }), /responsable.*activo/i);
  assert.ok(statements.some((sql) => /ue\.empresa_id = \$2/.test(sql)));
});

test("reassigning a personal reminder transfers responsibility instead of keeping the old owner", async () => {
  const statements = [];
  const assigneeProfileId = "00000000-0000-4000-8000-000000000002";
  const reassigned = row({
    owner_profile_id: null,
    assignee_profile_id: assigneeProfileId,
    kind: "delegated",
    version: 4,
  });
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/SELECT \*/.test(sql)) return { rows: [row()] };
      if (/FROM profiles p/.test(sql)) return { rows: [{ id: assigneeProfileId }] };
      if (/UPDATE calendar_activities SET assignee_profile_id/.test(sql)) return { rows: [reassigned] };
      if (/INSERT INTO calendar_activity_events/.test(sql)) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const domain = loadDomain(client);
  const result = await domain.updateCalendarActivity(session, activityId, 3, {
    type: "reassign",
    assigneeProfileId,
  });
  const update = statements.find((sql) => /UPDATE calendar_activities SET assignee_profile_id/.test(sql));
  assert.match(update, /owner_profile_id = NULL/);
  assert.equal(result.ownerProfileId, null);
  assert.equal(result.assigneeProfileId, assigneeProfileId);
  assert.equal(result.kind, "delegated");
});

test("completing recurrence preserves the finished row and creates the next occurrence idempotently", async () => {
  const statements = [];
  const current = row({ recurrence: { type: "daily", interval: 1 }, requires_completion_note: false });
  const completed = { ...current, workflow_status: "completed", completed_at: "2026-12-02T16:00:00Z", version: 4 };
  const client = {
    async query(sql) {
      statements.push(sql);
      if (/SELECT \*/.test(sql)) return { rows: [current] };
      if (/SET workflow_status = 'completed'/.test(sql)) return { rows: [completed] };
      if (/INSERT INTO calendar_activities/.test(sql)) return { rows: [{ id: "20000000-0000-4000-8000-000000000002" }] };
      if (/INSERT INTO calendar_activity_events/.test(sql)) return { rows: [] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  };
  const domain = loadDomain(client);
  await domain.updateCalendarActivity(session, activityId, 3, { type: "complete", note: "Hecho" });
  const occurrence = statements.find((sql) => /INSERT INTO calendar_activities/.test(sql));
  assert.match(occurrence, /source_type/);
  assert.match(occurrence, /ON CONFLICT/);
  assert.equal(statements.filter((sql) => /INSERT INTO calendar_activity_events/.test(sql)).length, 2);
  assert.equal(completed.workflow_status, "completed");
});

test("editing rejects invalid priority and an end before the start", async () => {
  let writes = 0;
  const client = {
    async query(sql) {
      if (/SELECT \*/.test(sql)) return { rows: [row()] };
      writes += 1;
      return { rows: [] };
    },
  };
  const domain = loadDomain(client);
  await assert.rejects(
    domain.updateCalendarActivity(session, activityId, 3, { type: "edit", patch: { priority: "impossible" } }),
    /prioridad/i,
  );
  await assert.rejects(
    domain.updateCalendarActivity(session, activityId, 3, {
      type: "edit",
      patch: { startsAt: "2026-12-04T13:00:00Z", dueAt: "2026-12-03T13:00:00Z" },
    }),
    /vencimiento.*anterior/i,
  );
  assert.equal(writes, 0);
});

test("workspace sends expectedVersion and recovers conflicts without silent retry", () => {
  const source = readFileSync(new URL("../src/app/calendar/calendar-workspace.tsx", import.meta.url), "utf8");
  assert.match(source, /expectedVersion/);
  assert.match(source, /response\.status === 409/);
  assert.match(source, /La actividad cambió mientras la editabas/);
  assert.match(source, /\/api\/calendar\/activities\?\$\{refreshQuery\}/);
  assert.match(source, /await refresh\(\)/);
});
