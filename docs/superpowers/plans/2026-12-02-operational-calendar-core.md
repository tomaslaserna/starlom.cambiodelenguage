# Operational Calendar Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the first independently useful release of Starlim's operational calendar: canonical activities, global quick capture, personal/team views, lifecycle actions, audit history, and mobile notifications.

**Architecture:** Add a tenant-scoped canonical activity model while preserving and backfilling the existing `recordatorios` and `tareas_asignadas`. A focused domain module owns authorization and lifecycle rules, authenticated API routes serve the global quick-add drawer and calendar workspace, and a deterministic parser proposes drafts that the user must confirm. Existing Web Push delivery consumes the canonical model after the new flows are stable.

**Tech Stack:** Next.js 16, React 19, TypeScript, PostgreSQL/Supabase, Node test runner, existing Starlim UI primitives and Web Push infrastructure.

**Spec:** `docs/superpowers/specs/2026-12-02-operational-calendar-design.md`

## Global Constraints

- Business timezone is `America/Argentina/Cordoba`.
- A simple activity must be confirmable in under ten seconds.
- No parsed text is persisted until the user sees and confirms date, time, assignee, recurrence, and link.
- An activity belongs to exactly one company and every write is audited.
- Personal activities are visible to their owner; delegated activities are visible to creator, assignee, and authorized managers.
- Push payloads contain no client, amount, activity description, or linked-entity detail.
- Existing `recordatorios` and `tareas_asignadas` history must remain available throughout migration and rollback.
- The first release must remain fully usable without AI or third-party calendar services.
- Mobile, keyboard, and touch interactions are first-class; drag-and-drop is an enhancement, never the only way to reschedule.

## Review Focus

- Ambiguous text such as `llamar a Italy el viernes` must return a visible choice instead of silently selecting a customer or date; Task 3 pins this.
- A deactivated or cross-company assignee must be rejected at write time even if their name was returned by an older search; Task 2 pins this.
- Two retries of the same legacy backfill or source-generated activity must not duplicate the activity; Task 1 pins this.
- Completing, cancelling, or rescheduling while another user has already changed the activity must return a conflict and preserve both users' intent; Task 6 pins this.
- A completed, cancelled, unassigned, or cross-company activity must never produce a push event; Task 7 pins this.

---

## File Structure

- `supabase/migrations/20261202190000_operational_calendar.sql` — canonical tables, constraints, indexes, RLS, idempotent legacy backfill, and temporary legacy-to-canonical sync triggers.
- `apps/web/src/lib/calendar-activities.ts` — activity types, tenant-scoped reads, writes, authorization, and lifecycle transitions.
- `apps/web/src/lib/calendar-quick-capture.ts` — pure deterministic capture parser and confidence/issues model.
- `apps/web/src/app/api/calendar/activities/route.ts` — authenticated list/create endpoint.
- `apps/web/src/app/api/calendar/activities/[id]/route.ts` — authenticated transition/update endpoint.
- `apps/web/src/app/api/calendar/capture/route.ts` — authenticated parse-and-resolve endpoint; never writes.
- `apps/web/src/components/calendar-quick-add.tsx` — global drawer, proposal confirmation, and compact/manual fields.
- `apps/web/src/app/calendar/calendar-workspace.tsx` — Today/Upcoming/Team/Overdue/History interface.
- `apps/web/src/app/calendar/page.tsx` — protected page composition and initial data.
- `apps/web/src/components/module-page.tsx` — global `+ Agendar` entry point.
- `apps/web/src/lib/push-notification-events.ts` — calendar push events from canonical activities.
- Focused tests under `apps/web/scripts/calendar-*.test.mjs`.

The ERP-module links and advanced intelligence from design Stages 2 and 3 receive separate plans after this core is exercised in production. This avoids coupling customer/order integrations to an unvalidated activity model.

### Task 1: Canonical activity persistence and legacy backfill

**Files:**
- Create: `supabase/migrations/20261202190000_operational_calendar.sql`
- Create: `apps/web/scripts/calendar-activity-migration.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `calendar_activities` and `calendar_activity_events` with UUID identities, tenant ownership, stable profile IDs, source idempotency, workflow status, scheduling fields, recurrence JSON, optional entity link, and optimistic `version`.
- Produces: unique `(empresa_id, source_type, source_id)` for legacy/system activities and indexed assignee/timing queries.
- Produces: idempotent triggers that mirror legacy inserts/updates until every writer has moved to the canonical service.

- [ ] **Step 1: Write the failing migration test**

Create `calendar-activity-migration.test.mjs` using PGlite fixtures for `empresas`, `profiles`, `usuario_empresa`, `recordatorios`, and `tareas_asignadas`. Assert:

```js
assert.equal(activityRows.length, 2);
assert.equal(activityRows[0].source_type, "recordatorio");
assert.equal(activityRows[1].source_type, "tarea_asignada");
assert.equal(activityRows[1].assignee_profile_id, assignedProfileId);
assert.equal(await rerunBackfill(), 0);
assert.equal(await insertLegacyReminderThenCountCanonical(), 1);
assert.equal(await updateLegacyReminderThenCountAuditEvents(), 1);
assert.equal(await anonCanSelect(), false);
```

Also assert RLS, grants only to `starlim_app`, an audit-event foreign key, the source unique constraint, and leading indexes for company/assignee/time and company/creator/time.

- [ ] **Step 2: Run the migration test and verify RED**

Run: `node --test scripts/calendar-activity-migration.test.mjs` from `apps/web`.

Expected: FAIL because the migration and tables do not exist.

- [ ] **Step 3: Create the migration**

Run: `npx supabase migration new operational_calendar` from the repository root and use the generated path in place of the planned timestamp if it differs.

Define checks for:

- `kind`: `reminder`, `delegated`, `sales_followup`, `collection`, `order`, `purchase`, `system`;
- `workflow_status`: `planned`, `in_progress`, `waiting`, `completed`, `cancelled`;
- `priority`: `normal`, `high`, `urgent`;
- a nonblank title;
- assignee required for every kind except a personal `reminder`;
- completion/cancellation metadata coherent with status;
- `version >= 1`.

Backfill both legacy tables with `INSERT ... ON CONFLICT DO NOTHING`, resolving usernames through active company memberships and retaining unmatched personal rows as owner-only activities without broadcasting them. Add guarded triggers for legacy inserts and status/date updates so CRM and automation writers cannot create calendar entries invisible to the new workspace during rollout.

- [ ] **Step 4: Run the migration test and verify GREEN**

Run: `node --test scripts/calendar-activity-migration.test.mjs`.

Expected: PASS with idempotent backfill, RLS, indexes, and audit constraints verified.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/*_operational_calendar.sql apps/web/scripts/calendar-activity-migration.test.mjs apps/web/package.json
git commit -m "feat: add canonical calendar activities"
```

### Task 2: Domain model, authorization, and authenticated API

**Files:**
- Create: `apps/web/src/lib/calendar-activities.ts`
- Create: `apps/web/src/app/api/calendar/activities/route.ts`
- Create: `apps/web/src/app/api/calendar/activities/[id]/route.ts`
- Create: `apps/web/scripts/calendar-activities-domain.test.mjs`
- Modify: `apps/web/src/lib/tasks.ts`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `CalendarActivity`, `CalendarActivityDraft`, `CalendarActivityFilters`, and `CalendarActivityCommand` types.
- Produces: `listCalendarActivities(session, filters): Promise<CalendarActivity[]>`.
- Produces: `createCalendarActivity(session, draft): Promise<CalendarActivity>`.
- Produces: `updateCalendarActivity(session, id, expectedVersion, command): Promise<CalendarActivity>`.
- Consumes: Task 1 tables and existing `AuthSession`, `withCompanyContext`, role/permission helpers.

- [ ] **Step 1: Write failing domain tests**

Cover personal visibility, creator/assignee visibility, manager team visibility, cross-company exclusion, active-assignee validation, parameterized filters, and API authentication. Pin the stale-selection case:

```js
await assert.rejects(
  domain.createCalendarActivity(session, { ...draft, assigneeProfileId: inactiveUserId }),
  /responsable.*activo/i,
);
assert.equal(writes.length, 0);
```

- [ ] **Step 2: Run the domain tests and verify RED**

Run: `node --test scripts/calendar-activities-domain.test.mjs`.

Expected: FAIL because the module and routes are absent.

- [ ] **Step 3: Implement types and reads**

In `calendar-activities.ts`, expose exact filter values `today`, `upcoming`, `team`, `overdue`, `history`, resolve all day boundaries with `BUSINESS_TIME_ZONE`, and compute `timingState: "scheduled" | "pending" | "overdue"` without mutating workflow status.

- [ ] **Step 4: Implement creates and the two API routes**

Validate title length, timestamps, recurrence shape, company-scoped entity metadata, active company membership, and authorization server-side. Insert the initial `created` event in the same transaction. `POST` returns `201`; unauthenticated requests return `401`; invalid assignees return `400/404` without writes.

- [ ] **Step 5: Move the existing task facade to canonical reads and writes**

Keep the exported `listTasks`, `createTask`, and `completeTask` signatures used by the home page and existing actions, but implement them as adapters over the canonical domain. This makes activities created by the new drawer visible to existing pending-task surfaces while the Task 1 triggers keep older direct SQL writers visible to the canonical workspace.

- [ ] **Step 6: Run tests and verify GREEN**

Run: `node --test scripts/calendar-activities-domain.test.mjs`.

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/calendar-activities.ts apps/web/src/lib/tasks.ts apps/web/src/app/api/calendar apps/web/scripts/calendar-activities-domain.test.mjs apps/web/package.json
git commit -m "feat: add calendar activity domain"
```

### Task 3: Deterministic quick-capture proposal

**Files:**
- Create: `apps/web/src/lib/calendar-quick-capture.ts`
- Create: `apps/web/src/app/api/calendar/capture/route.ts`
- Create: `apps/web/scripts/calendar-quick-capture.test.mjs`

**Interfaces:**
- Produces: `parseCalendarCapture(text, context): CalendarCaptureProposal`.
- `CalendarCaptureProposal` contains `title`, `startsAt`, `assigneeCandidates`, `entityCandidates`, `recurrence`, `issues`, and `confidence: "high" | "needs_confirmation"`.
- Consumes: Task 2 active employees and optional entity candidate search; this endpoint never calls a write function.

- [ ] **Step 1: Write failing parser tests**

Test exact Argentina-local interpretation for:

- `mañana 10 hs`;
- `el viernes a las 14:30`;
- `en 15 minutos`;
- `todos los lunes 9 hs`;
- `asignar a Lucas`;
- duplicate employee/customer names;
- absent date/time;
- malformed/empty input.

Pin ambiguity:

```js
assert.equal(proposal.confidence, "needs_confirmation");
assert.equal(proposal.entityCandidates.length, 2);
assert.ok(proposal.issues.includes("entity_ambiguous"));
assert.equal(proposal.persisted, undefined);
```

- [ ] **Step 2: Run parser tests and verify RED**

Run: `node --test scripts/calendar-quick-capture.test.mjs`.

Expected: FAIL because the parser is absent.

- [ ] **Step 3: Implement the pure parser**

Use explicit Spanish patterns and `Intl`/existing timezone helpers. Do not add an AI dependency. Strip recognized scheduling/assignment clauses from the proposed title while retaining the original text for correction. Never choose among multiple candidates.

- [ ] **Step 4: Implement the parse-only API route**

Require a staff session, cap input at 500 characters, fetch active same-company assignees and candidate entities, and return only the proposal. It must not import or call `createCalendarActivity`.

- [ ] **Step 5: Run tests and verify GREEN**

Run: `node --test scripts/calendar-quick-capture.test.mjs`.

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/lib/calendar-quick-capture.ts apps/web/src/app/api/calendar/capture/route.ts apps/web/scripts/calendar-quick-capture.test.mjs
git commit -m "feat: propose calendar activities from quick capture"
```

### Task 4: Global quick-add drawer and confirmation

**Files:**
- Create: `apps/web/src/components/calendar-quick-add.tsx`
- Create: `apps/web/scripts/calendar-quick-add-ui.test.mjs`
- Modify: `apps/web/src/components/module-page.tsx`
- Modify: `apps/web/src/components/seller-mobile-navigation.tsx`

**Interfaces:**
- Consumes: Task 2 create API and Task 3 parse API.
- Produces: global `+ Agendar`, mobile quick action, compact proposal confirmation, and progressive `Más opciones` fields.

- [ ] **Step 1: Write failing UI contract tests**

Assert the global entry points, autofocus, parse-first flow, visible proposed date/time/assignee/link, ambiguous-choice controls, disabled save while issues remain, and advanced fields hidden by default. Assert keyboard `Ctrl/Cmd+K` does not conflict with existing shortcuts; choose `Ctrl/Cmd+Shift+A` for Agendar.

- [ ] **Step 2: Run UI tests and verify RED**

Run: `node --test scripts/calendar-quick-add-ui.test.mjs`.

Expected: FAIL because the component and entry points do not exist.

- [ ] **Step 3: Implement the drawer state machine**

Use states `capture`, `proposal`, `saving`, `success`, `error`. `Enter` requests a proposal; only an explicit `Guardar` posts the confirmed draft. Preserve user input on API error and announce results with `aria-live`.

- [ ] **Step 4: Implement compact and advanced fields**

Always show title, date/time, responsible user, and optional relation. Reveal description, priority, recurrence, advance notice, and completion-note requirement only from `Más opciones`; render recurrence-specific controls conditionally.

- [ ] **Step 5: Wire desktop and mobile entry points**

Mount one shared drawer at the ModulePage shell, expose buttons in desktop header and mobile navigation, and avoid duplicate component state.

- [ ] **Step 6: Run UI, accessibility, and lint checks**

Run: `node --test scripts/calendar-quick-add-ui.test.mjs && npx eslint src/components/calendar-quick-add.tsx src/components/module-page.tsx src/components/seller-mobile-navigation.tsx`.

Expected: PASS with zero lint errors.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/components/calendar-quick-add.tsx apps/web/src/components/module-page.tsx apps/web/src/components/seller-mobile-navigation.tsx apps/web/scripts/calendar-quick-add-ui.test.mjs
git commit -m "feat: add global calendar quick capture"
```

### Task 5: Today, Upcoming, Team, Overdue, and History workspace

**Files:**
- Create: `apps/web/src/app/calendar/calendar-workspace.tsx`
- Create: `apps/web/scripts/calendar-workspace-ui.test.mjs`
- Modify: `apps/web/src/app/calendar/page.tsx`
- Modify: `apps/web/src/app/crm/calendario/page.tsx`

**Interfaces:**
- Consumes: Task 2 list API and `CalendarActivity` view model.
- Produces: URL-addressable tabs `today`, `upcoming`, `team`, `overdue`, `history`; Agenda/Week/Month modes under Upcoming.

- [ ] **Step 1: Write failing workspace tests**

Assert Today is the default, personal/delegated/system badges are distinct, no-hour activities have their own section, team controls are permission-gated, overdue rows expose a decision action, and mobile defaults Upcoming to Agenda. Assert a date cell/timeline action preloads the selected date without relying on drag.

- [ ] **Step 2: Run workspace tests and verify RED**

Run: `node --test scripts/calendar-workspace-ui.test.mjs`.

Expected: FAIL because the workspace does not exist.

- [ ] **Step 3: Implement server composition and URL filters**

`page.tsx` validates `view`, `mode`, `assignee`, `kind`, `status`, `from`, and `to`; it requests only the selected window and passes initial rows and permissions to `CalendarWorkspace`.

- [ ] **Step 4: Implement Today and Agenda**

Group by local date/time, then no-hour items. Keep primary actions visible on desktop and in the mobile `…` menu. Empty states offer `+ Agendar` instead of dead ends.

- [ ] **Step 5: Implement Week, Month, Team, Overdue, and History**

Use native CSS grid and buttons; add no calendar-library dependency. Week/Month selection opens the Task 4 drawer with a prefilled local date. Overdue always exposes complete, reschedule, cancel, and permitted reassign actions.

- [ ] **Step 6: Make CRM calendar reuse the same workspace**

Remove the parallel CRM agenda presentation while retaining CRM-specific deep links and filters through query parameters.

- [ ] **Step 7: Run tests, responsive contract checks, and lint**

Run: `node --test scripts/calendar-workspace-ui.test.mjs scripts/notifications-wiring.test.mjs && npx eslint src/app/calendar src/app/crm/calendario`.

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/app/calendar apps/web/src/app/crm/calendario apps/web/scripts/calendar-workspace-ui.test.mjs
git commit -m "feat: build operational calendar workspace"
```

### Task 6: Lifecycle actions, audit history, and concurrency

**Files:**
- Create: `apps/web/scripts/calendar-activity-lifecycle.test.mjs`
- Modify: `apps/web/src/lib/calendar-activities.ts`
- Modify: `apps/web/src/app/api/calendar/activities/[id]/route.ts`
- Modify: `apps/web/src/app/calendar/calendar-workspace.tsx`

**Interfaces:**
- Consumes: Task 2 `updateCalendarActivity` and Task 5 action controls.
- Produces commands `start`, `wait`, `complete`, `snooze`, `reschedule`, `reassign`, `cancel`, each requiring `expectedVersion`.

- [ ] **Step 1: Write failing lifecycle tests**

Cover transition rules, required notes, permission checks, recurrence occurrence preservation, cancellation reason, and one audit row per successful command. Pin concurrency:

```js
await firstUpdate({ expectedVersion: 3, command: "snooze" });
await assert.rejects(
  secondUpdate({ expectedVersion: 3, command: "complete" }),
  (error) => error.status === 409,
);
assert.equal(await eventCount(), 2); // created + first update only
```

- [ ] **Step 2: Run lifecycle tests and verify RED**

Run: `node --test scripts/calendar-activity-lifecycle.test.mjs`.

Expected: FAIL because transitions are incomplete.

- [ ] **Step 3: Implement transactional lifecycle commands**

Lock by `id`, `empresa_id`, and `version`; authorize before updating; increment version; insert the event in the same transaction. `waiting` requires a new future follow-up. `complete` requires a note only when configured. Reassignment requires an active same-company profile.

- [ ] **Step 4: Implement recurrence occurrence creation**

On completion, preserve the finished row and idempotently create the next occurrence using the recurrence rule and a source occurrence key. Never reopen or overwrite history.

- [ ] **Step 5: Wire optimistic UI with conflict recovery**

On `409`, refetch the activity and show `La actividad cambió mientras la editabas`; do not silently replay the stale command.

- [ ] **Step 6: Run lifecycle/domain/UI tests and verify GREEN**

Run: `node --test scripts/calendar-activity-lifecycle.test.mjs scripts/calendar-activities-domain.test.mjs scripts/calendar-workspace-ui.test.mjs`.

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/calendar-activities.ts apps/web/src/app/api/calendar/activities/[id]/route.ts apps/web/src/app/calendar/calendar-workspace.tsx apps/web/scripts/calendar-activity-lifecycle.test.mjs
git commit -m "feat: add audited calendar lifecycle"
```

### Task 7: Canonical mobile notifications and complete verification

**Files:**
- Create: `apps/web/scripts/calendar-push-events.test.mjs`
- Modify: `apps/web/src/lib/push-notification-events.ts`
- Modify: `apps/web/public/sw.js`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: Task 1 activities, Task 2 authorization model, existing push subscriptions and dispatcher.
- Produces: one private calendar event per assigned activity occurrence, with authenticated deep link `/calendar?activity=<uuid>`.

- [ ] **Step 1: Write failing push-event tests**

Assert the current five-minute Argentina window, advance notice, recurrence occurrence identity, generic payload, user/company authorization, and no event for completed/cancelled/unassigned/cross-company rows:

```js
assert.deepEqual(events.map((event) => event.userId), [activeAssigneeId]);
assert.equal(JSON.stringify(events).includes(customerName), false);
assert.equal(events[0].href, `/calendar?activity=${activityId}`);
```

- [ ] **Step 2: Run push tests and verify RED**

Run: `node --test scripts/calendar-push-events.test.mjs`.

Expected: FAIL because push still reads legacy tables and the service worker does not accept safe activity links.

- [ ] **Step 3: Read canonical events and secure deep links**

Query only active same-company assignees and actionable workflow statuses. Build generic title/body and an activity UUID query parameter. In the service worker, validate pathname and UUID-shaped query before navigating; fall back to `/calendar`.

- [ ] **Step 4: Remove legacy notification reads only after parity tests pass**

Keep legacy tables for rollback/history but stop producing pushes from them to prevent duplicates.

- [ ] **Step 5: Add all calendar tests to the main test command**

Add a `test:calendar` script and invoke it from `npm test`, preserving the existing `test:push` suite.

- [ ] **Step 6: Run complete verification**

Run from `apps/web`:

```bash
npm run test:calendar
npm run test:push
npm test
npx eslint src scripts
npm run build
```

Expected: all focused and historical tests pass, zero lint errors, production build exits `0`.

- [ ] **Step 7: Apply migration and verify production schema before code deployment**

Use the connected Supabase project, verify RLS/grants/indexes/backfill counts, and confirm rerunning the source backfill inserts zero rows. Do not delete legacy data.

- [ ] **Step 8: Publish and run smoke checks**

Verify authenticated create, confirm, complete, snooze, team visibility, mobile layout, push dispatch, service-worker navigation, and rollback compatibility. Monitor deployment/runtime errors before announcing completion.

- [ ] **Step 9: Commit verification fixes**

```bash
git add apps/web supabase/migrations
git commit -m "chore: verify operational calendar"
```

## Follow-on Plans

After operators validate the core:

1. **ERP calendar integrations:** contextual creation and stable links for customers, leads, quotes, orders, collections, purchases, and suppliers; source idempotency; Motor de ventas consolidation.
2. **Calendar intelligence:** expanded Spanish parsing, duplicate/conflict detection, suggestions, and adoption metrics, without making AI a persistence dependency.
