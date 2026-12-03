# Calendar Reliability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Starlim calendar creation, navigation, actions, recurrence, and notifications reliable and efficient on web and mobile.

**Architecture:** Keep `calendar_activities` as the canonical domain. Add focused client helpers for draft resolution and period navigation, reuse the existing API routes, and extend domain helpers for deterministic recurrence and resilient notification windows. UI state refreshes from the exact active query after writes.

**Tech Stack:** Next.js App Router, React, TypeScript, PostgreSQL/Supabase, Web Push, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-03-calendar-reliability-design.md`

## Global Constraints

- Business timezone remains `America/Argentina/Cordoba`.
- Preserve optimistic versioning and tenant scoping.
- No destructive migration and no external calendar integration.
- Every behavior change follows red-green TDD.
- Preserve existing Starlim components and visual language.

## Review Focus

- A manually selected weekly recurrence must override a `none` parser proposal.
- A 31st-day monthly recurrence must clamp to the next month's final valid day.
- A rescheduled overdue activity must disappear from the overdue result immediately.
- A scheduler delay longer than five minutes must recover exactly one notification.
- Closing and reopening quick capture must never restore a stale draft.

---

### Task 1: Reliable quick capture

**Files:**
- Modify: `apps/web/src/components/calendar-quick-add.tsx`
- Modify: `apps/web/src/app/api/calendar/capture/route.ts`
- Modify: `apps/web/src/lib/calendar-quick-capture.ts`
- Test: `apps/web/scripts/calendar-quick-add-ui.test.mjs`
- Test: `apps/web/scripts/calendar-quick-capture.test.mjs`

**Interfaces:**
- Produces: full active `assignees` and searchable `entities` in the proposal payload; deterministic manual recurrence payload.

- [ ] Write failing tests for full selectors, corrected issue removal, manual weekly recurrence, stale-draft reset, and common Spanish date phrases.
- [ ] Run both calendar capture tests and verify the new cases fail for the intended reasons.
- [ ] Implement parser additions and proposal payload changes.
- [ ] Implement controlled selector/search behavior and consistent drawer reset.
- [ ] Dispatch a calendar refresh event after save.
- [ ] Run both tests and verify they pass.

### Task 2: Correct domain actions and recurrence

**Files:**
- Modify: `apps/web/src/lib/calendar-activities.ts`
- Test: `apps/web/scripts/calendar-activity-lifecycle.test.mjs`
- Test: `apps/web/scripts/calendar-activities-domain.test.mjs`

**Interfaces:**
- Produces: `nextCalendarOccurrence(base, recurrence, timeZone)` and validated action transitions.

- [ ] Write failing tests for monthly clamping, recurrence audit creation, edit validation, and authorized creator reassignment.
- [ ] Run lifecycle/domain tests and verify failures.
- [ ] Implement timezone-aware recurrence and action validation.
- [ ] Insert an audit event for the next generated occurrence in the same transaction.
- [ ] Run lifecycle/domain tests and verify they pass.

### Task 3: Navigable calendar workspace

**Files:**
- Modify: `apps/web/src/app/calendar/page.tsx`
- Modify: `apps/web/src/app/calendar/calendar-workspace.tsx`
- Create: `apps/web/src/app/calendar/calendar-period.ts`
- Test: `apps/web/scripts/calendar-workspace-ui.test.mjs`
- Create: `apps/web/scripts/calendar-period.test.mjs`

**Interfaces:**
- Consumes: calendar activity commands from Task 2.
- Produces: `calendarPeriod(mode, anchor, timeZone)` with 7 or 42 dates; query-preserving refresh.

- [ ] Write failing tests for 42-day months, previous/next periods, exact query refresh, action permissions, and removal after bucket-changing commands.
- [ ] Run workspace/period tests and verify failures.
- [ ] Implement period helpers and URL anchor handling.
- [ ] Replace prompt actions with an accessible action/edit panel.
- [ ] Add filters, metadata, counters, activity opening, and live refresh.
- [ ] Run workspace/period tests and verify they pass.

### Task 4: Resilient push delivery

**Files:**
- Modify: `apps/web/src/lib/push-notification-events.ts`
- Modify: `apps/web/src/components/push-notification-settings.tsx`
- Test: `apps/web/scripts/calendar-push-events.test.mjs`
- Test: `apps/web/scripts/push-notifications-ui.test.mjs`

**Interfaces:**
- Produces: recoverable due-event query whose idempotency remains enforced by `push_notification_deliveries`.

- [ ] Write failing tests for delayed cron recovery, closed-event exclusion, exact title/deep link, and disabled-device status.
- [ ] Run push tests and verify failures.
- [ ] Extend the recovery window and exclude already delivered occurrence keys in the query.
- [ ] Surface device notification status from Calendar without requesting permission automatically.
- [ ] Run push tests and verify they pass.

### Task 5: Full verification and regression review

**Files:**
- Modify only if a failing verification exposes an in-scope regression.

**Interfaces:**
- Consumes: Tasks 1–4.

- [ ] Run `npm run test:calendar`.
- [ ] Run `npm run test:push`.
- [ ] Run `npm test` and record every failure by name.
- [ ] Run `npm run build`.
- [ ] Inspect desktop and mobile calendar flows in an authenticated preview.
- [ ] Verify creation, edit, filters, recurrence, period navigation, permissions, overdue movement, and notification settings against the spec.

