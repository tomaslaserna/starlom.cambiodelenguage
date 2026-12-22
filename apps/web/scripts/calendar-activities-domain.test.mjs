import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadTypeScriptModule(relativePath, aliases = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const moduleRequire = (specifier) => aliases[specifier] ?? require(specifier);
  Function("require", "module", "exports", compiled)(moduleRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const session = {
  userId: "00000000-0000-4000-8000-000000000001",
  username: "augusto",
  role: "vendedor",
  companyId: 7,
};

function activityRow(overrides = {}) {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    empresa_id: 7,
    creator_profile_id: session.userId,
    owner_profile_id: session.userId,
    assignee_profile_id: null,
    kind: "reminder",
    workflow_status: "planned",
    priority: "normal",
    title: "Llamar a Italy",
    description: "",
    starts_at: null,
    due_at: "2099-12-02T15:00:00Z",
    remind_at: "2099-12-02T14:45:00Z",
    recurrence: { type: "none" },
    entity_type: "customer",
    entity_id: "99",
    requires_completion_note: false,
    completion_note: null,
    completed_at: null,
    cancellation_reason: null,
    cancelled_at: null,
    version: 1,
    created_at: "2026-12-02T12:00:00Z",
    updated_at: "2026-12-02T12:00:00Z",
    creator_name: "Augusto",
    assignee_name: null,
    owner_name: "Augusto",
    ...overrides,
  };
}

function loadDomain(dbOverrides = {}, signals = []) {
  return loadTypeScriptModule("../src/lib/calendar-activities.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/administration-calendar-signals": { listAdministrationCalendarSignals: async () => signals },
    "@/lib/db": {
      queryWithCompanyContext: async () => ({ rows: [] }),
      withCompanyContext: async () => undefined,
      ...dbOverrides,
    },
    "@/lib/timezone": { BUSINESS_TIME_ZONE: "America/Argentina/Cordoba" },
  });
}

test("calendar reads remain company-scoped and expose only personal participation to regular staff", async () => {
  const calls = [];
  const domain = loadDomain({
    queryWithCompanyContext: async (companyId, sql, params) => {
      calls.push({ companyId, sql, params });
      return { rows: [activityRow()] };
    },
  });
  const result = await domain.listCalendarActivities(session, { view: "today", search: "Italy" });
  assert.equal(result.length, 1);
  assert.equal(result[0].timingState, "scheduled");
  assert.equal(calls[0].companyId, 7);
  assert.match(calls[0].sql, /a\.empresa_id = \$1/);
  assert.match(calls[0].sql, /owner_profile_id = \$2|creator_profile_id = \$2/);
  assert.doesNotMatch(calls[0].sql, /Italy/);
  assert.ok(calls[0].params.includes("%Italy%"));
  assert.ok(calls[0].params.includes("America/Argentina/Cordoba"));
});

test("an activity deep-link resolves the exact permitted row regardless of its calendar bucket", async () => {
  const source = readFileSync(new URL("../src/lib/calendar-activities.ts", import.meta.url), "utf8");
  assert.match(source, /activityId\?: string/);
  assert.match(source, /UUID_PATTERN\.test\(filters\.activityId\)/);
  assert.match(source, /a\.id = \$\$\{params\.length\}::uuid/);
  assert.match(source, /if \(filters\.activityId\)[\s\S]*else if \(view === "today"\)/);
});

test("manager team view is explicit while every result remains tenant-scoped", async () => {
  const calls = [];
  const domain = loadDomain({
    queryWithCompanyContext: async (_companyId, sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  await domain.listCalendarActivities({ ...session, role: "administrador" }, { view: "team" });
  assert.match(calls[0].sql, /a\.empresa_id = \$1/);
  assert.match(calls[0].sql, /assignee_profile_id IS NOT NULL/);
  assert.deepEqual(calls[0].params, [7, 100]);
  assert.match(calls[0].sql, /LIMIT \$2/);
  assert.doesNotMatch(calls[0].sql, /\$3/);
});

test("an explicit calendar period replaces the rolling upcoming cutoff", async () => {
  const calls = [];
  const domain = loadDomain({
    queryWithCompanyContext: async (_companyId, sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  await domain.listCalendarActivities(session, {
    view: "upcoming",
    from: "2026-11-30T03:00:00.000Z",
    to: "2026-12-07T02:59:59.000Z",
  });
  const sql = calls.at(-1).sql;
  assert.match(sql, /COALESCE\(a\.due_at, a\.remind_at, a\.starts_at\) >= \$\d+::timestamptz/);
  assert.doesNotMatch(sql, /COALESCE\(a\.due_at, a\.remind_at, a\.starts_at\) >= now\(\)/);
});

test("a stale, inactive or cross-company assignee is rejected before any activity write", async () => {
  const statements = [];
  const domain = loadDomain({
    withCompanyContext: async (companyId, callback) => callback({
      async query(sql, params = []) {
        statements.push({ sql, params, companyId });
        return { rows: [] };
      },
    }),
  });

  await assert.rejects(
    domain.createCalendarActivity(session, {
      kind: "delegated",
      title: "Preparar pedido",
      assigneeProfileId: "00000000-0000-4000-8000-000000000002",
      priority: "high",
      recurrence: { type: "none" },
    }),
    /responsable.*activo/i,
  );
  assert.equal(statements.filter(({ sql }) => /INSERT INTO calendar_activities/.test(sql)).length, 0);
  assert.match(statements[0].sql, /ue\.empresa_id = \$2/);
  assert.match(statements[0].sql, /ue\.activo = true/i);
});

test("creating an activity and its initial audit event is atomic and profile-based", async () => {
  const statements = [];
  const row = activityRow({
    kind: "delegated",
    owner_profile_id: null,
    assignee_profile_id: "00000000-0000-4000-8000-000000000002",
  });
  const domain = loadDomain({
    withCompanyContext: async (companyId, callback) => callback({
      async query(sql, params = []) {
        statements.push({ sql, params, companyId });
        if (/FROM profiles p/.test(sql)) return { rows: [{ id: params[0], username: "lucas" }] };
        if (/INSERT INTO calendar_activities/.test(sql)) return { rows: [row] };
        if (/INSERT INTO calendar_activity_events/.test(sql)) return { rows: [] };
        throw new Error(`Unexpected query: ${sql}`);
      },
    }),
  });

  const created = await domain.createCalendarActivity(session, {
    kind: "delegated",
    title: "Preparar pedido",
    assigneeProfileId: "00000000-0000-4000-8000-000000000002",
    priority: "high",
    recurrence: { type: "none" },
  });
  assert.equal(created.assigneeProfileId, "00000000-0000-4000-8000-000000000002");
  const insert = statements.find(({ sql }) => /INSERT INTO calendar_activities/.test(sql));
  assert.equal(insert.params[0], 7);
  assert.equal(insert.params[1], session.userId);
  assert.ok(statements.some(({ sql }) => /INSERT INTO calendar_activity_events/.test(sql)));
});

test("calendar activity API routes require an authenticated session and delegate to the domain", () => {
  const collectionRoute = readFileSync(new URL("../src/app/api/calendar/activities/route.ts", import.meta.url), "utf8");
  const itemRoute = readFileSync(new URL("../src/app/api/calendar/activities/[id]/route.ts", import.meta.url), "utf8");
  assert.match(collectionRoute, /requireApiSession\(/);
  assert.match(collectionRoute, /listCalendarActivities\(session/);
  assert.match(collectionRoute, /createCalendarActivity\(session/);
  assert.match(collectionRoute, /201/);
  assert.match(itemRoute, /requireApiSession\(/);
  assert.match(itemRoute, /updateCalendarActivity\(\s*session/);
});

test("calendar merges derived and personal rows before applying priority order and limit", async () => {
  const signal = { id: "administration:7:echeq:91:due:2099-12-02", kind: "system", priority: "high",
    dueAt: "2099-12-02T12:00:00Z", href: "/administration/treasury?echeq=91#echeq-91" };
  const domain = loadDomain({ queryWithCompanyContext: async () => ({ rows: [activityRow()] }) }, [signal]);
  const rows = await domain.listCalendarActivities(session);
  assert.deepEqual(rows.map(row => row.id), [signal.id, activityRow().id]);
  assert.deepEqual(await domain.listCalendarActivities(session, { limit: 1 }), [signal]);
  await assert.rejects(domain.updateCalendarActivity(session, signal.id, 1, { type: "start" }), { status: 400 });
});

test("database Date timestamps render in the home agenda and leave the domain as ISO strings", async () => {
  const instant = new Date("2099-12-02T15:00:00.000Z");
  const domain = loadDomain({ queryWithCompanyContext: async () => ({ rows: [activityRow({
    starts_at: instant, due_at: instant, remind_at: instant,
    completed_at: instant, cancelled_at: instant, created_at: instant, updated_at: instant,
  })] }) });
  const [activity] = await domain.listCalendarActivities(session);
  const { formatDateTime } = loadTypeScriptModule("../src/lib/format.ts");
  assert.doesNotThrow(() => formatDateTime(activity.dueAt));
  for (const key of ["startsAt", "dueAt", "remindAt", "completedAt", "cancelledAt", "createdAt", "updatedAt"]) {
    assert.equal(activity[key], instant.toISOString(), key);
  }
});
