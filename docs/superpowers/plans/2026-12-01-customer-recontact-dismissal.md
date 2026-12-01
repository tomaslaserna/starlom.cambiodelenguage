# Customer Recontact Dismissal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an auditable dismissal flow for customer recontact missions, with rhythm-based recurrence for current customers and permanent suppression for rejected service.

**Architecture:** Extend the append-only mission completion ledger with a resolution field. Keep customer resolutions company-wide, compute `already_customer` review dates from delivered purchase cadence on the server, and enforce the resulting state in the existing mission builder. Add an accessible overflow menu and reason dialog only to customer missions.

**Tech Stack:** Next.js App Router, React, TypeScript, PostgreSQL/Supabase migrations, Node test runner, Tailwind UI.

**Spec:** `docs/superpowers/specs/2026-12-01-customer-recontact-dismissal-design.md`

## Global Constraints

- Do not delete customers, sales, mission history, or commercial activity.
- Resolution values are exactly `completed`, `already_customer`, and `service_rejected`.
- `already_customer` cadence is clamped to 7–90 days and calculated server-side.
- `service_rejected` suppresses automatic customer recontact indefinitely.
- Only `cliente` missions receive the new dismissal action and overflow menu.
- Existing records remain `completed` through a database default.

## Review Focus

- A forged reason or non-client mission key must return a validation error without writing a row — covered in Task 1.
- A second operator must see a company-wide customer dismissal — covered in Task 1 state-query contract.
- A customer with fewer than two delivered purchases must use a safe 30-day fallback — covered in Task 1.
- A purchase after dismissal must consume the old customer resolution but must not revive non-customer missions — covered in Task 2.
- A missing phone number must omit WhatsApp while preserving Ficha 360° and dismissal — covered in Task 3.

---

### Task 1: Persist and validate customer dismissal resolutions

**Files:**
- Create: `supabase/migrations/20261201000100_sales_mission_dismissal_reasons.sql`
- Modify: `apps/web/src/lib/sales-missions.ts`
- Modify: `apps/web/src/app/sales-engine/actions.ts`
- Test: `apps/web/scripts/sales-mission-completion.test.mjs`

**Interfaces:**
- Produces: `SalesMissionResolution = "completed" | "already_customer" | "service_rejected"`.
- Produces: `dismissCustomerRecontact(session, input: { missionKey: string; customerId: string; reason: Exclude<SalesMissionResolution, "completed"> }): Promise<void>`.
- Produces: `dismissCustomerRecontactAction(formData: FormData): Promise<void>`.
- Extends: `SalesMissionState.resolution: SalesMissionResolution`.

- [ ] **Step 1: Write failing migration and domain contract tests**

Assert the migration adds `resolution` with the three-value check and default, the action accepts only the two dismissal reasons, company-wide customer state is selected independently of seller, and the cadence code clamps to 7–90 days with a 30-day fallback.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `node --test scripts/sales-mission-completion.test.mjs`
Expected: FAIL on missing resolution migration, action, and domain symbols.

- [ ] **Step 3: Add the migration and domain implementation**

Add `resolution TEXT NOT NULL DEFAULT 'completed'` with the exact check. Implement strict mission/reason validation, access validation, delivered-sale cadence lookup, server-side review date, and append-only insertion. Read customer mission state company-wide while retaining seller scoping for other mission kinds.

- [ ] **Step 4: Run the focused test and TypeScript**

Run: `node --test scripts/sales-mission-completion.test.mjs && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261201000100_sales_mission_dismissal_reasons.sql apps/web/src/lib/sales-missions.ts apps/web/src/app/sales-engine/actions.ts apps/web/scripts/sales-mission-completion.test.mjs
git commit -m "feat(sales-engine): persist recontact dismissal reasons"
```

### Task 2: Apply recurrence and permanent suppression rules

**Files:**
- Modify: `apps/web/src/lib/crm-missions.ts`
- Test: `apps/web/scripts/crm-missions.test.mjs`

**Interfaces:**
- Consumes: `SalesMissionState.resolution` from Task 1.
- Produces: customer mission filtering that distinguishes current-customer closure from rejected service.

- [ ] **Step 1: Write failing behavior tests**

Add cases proving: `service_rejected` never returns; `already_customer` stays hidden before its review date; it returns when due without a purchase; a purchase after any customer resolution allows a later rhythm-generated customer mission; a purchase after a quote/list/lead completion still suppresses that old mission.

- [ ] **Step 2: Run the focused test and verify RED**

Run: `node --test scripts/crm-missions.test.mjs`
Expected: FAIL on the new resolution cases.

- [ ] **Step 3: Implement the minimal filter rules**

Update the final mission-state filter in `buildCrmMissions()` using mission kind, resolution, purchase-after-completion, and next follow-up date. Do not change scoring or lane assignment.

- [ ] **Step 4: Run focused tests**

Run: `node --test scripts/crm-missions.test.mjs scripts/sales-mission-completion.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/crm-missions.ts apps/web/scripts/crm-missions.test.mjs
git commit -m "fix(sales-engine): reopen customer missions after new inactivity"
```

### Task 3: Add the overflow menu and reason dialog

**Files:**
- Modify: `apps/web/src/app/sales-engine/daily-missions.tsx`
- Modify: `apps/web/scripts/seller-mobile-shell.test.mjs`
- Modify: `apps/web/scripts/sales-mission-completion.test.mjs`

**Interfaces:**
- Consumes: `dismissCustomerRecontactAction(formData)` from Task 1.
- Preserves: `completeSalesMissionAction` and the existing completion form.

- [ ] **Step 1: Write failing UI source-contract tests**

Assert customer missions expose an accessible `…` button, WhatsApp only when a phone exists, Ficha 360° always, and an Eliminar recontacto dialog with the exact two reasons. Assert non-client missions retain their normal primary actions and do not receive the dismissal form.

- [ ] **Step 2: Run the UI contracts and verify RED**

Run: `node --test --test-name-pattern="Motor de ventas|recontacto" scripts/seller-mobile-shell.test.mjs scripts/sales-mission-completion.test.mjs`
Expected: FAIL on missing overflow menu and dismissal form.

- [ ] **Step 3: Implement the customer-only UI**

Use component state for one open menu and one selected dismissal. Render a keyboard-accessible button with `aria-label`, conditionally render WhatsApp, always render `mission.href` as Ficha 360°, and submit one of the two exact reasons through `dismissCustomerRecontactAction` after confirmation.

- [ ] **Step 4: Run UI, domain, type and lint checks**

Run: `node --test scripts/crm-missions.test.mjs scripts/sales-mission-completion.test.mjs && node --test --test-name-pattern="el Motor de ventas muestra misiones" scripts/seller-mobile-shell.test.mjs && npx tsc --noEmit && npx eslint src/app/sales-engine src/lib/crm-missions.ts src/lib/sales-missions.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/sales-engine/daily-missions.tsx apps/web/scripts/seller-mobile-shell.test.mjs apps/web/scripts/sales-mission-completion.test.mjs
git commit -m "feat(sales-engine): add customer recontact menu"
```

### Task 4: Regression, review and release readiness

**Files:**
- Modify only if a regression directly caused by Tasks 1–3 is found.

**Interfaces:**
- Consumes all previous task outputs.
- Produces a verified branch; publication requires the user's explicit release instruction.

- [ ] **Step 1: Run targeted and repository verification**

Run targeted tests, `npx tsc --noEmit`, ESLint, `npm run build`, and `npm test`. Compare repository-wide failures with the pre-existing baseline and fix any new failure introduced by this feature.

- [ ] **Step 2: Review the complete diff**

Check tenant isolation, operator access, append-only history, the two recurrence paths, keyboard behavior, mobile layout, and absence of unrelated files.

- [ ] **Step 3: Prepare release handoff**

Report verification evidence and the migration requirement. Do not push to production until explicitly requested.
