# Administration Daily Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current Administration experience with four practical workspaces for executive control, results, treasury and obligations while preserving financial history and auditability.

**Architecture:** Keep the existing financial sources and transactional tables, add only the metadata required for occasional expenses and instrumented obligations, and expose focused server-side read models for four dedicated routes. Mutations remain atomic and idempotent; client components only collect input and display server results.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL/Supabase, PGlite integration tests, Node test runner, Tailwind/UI components already in the repository.

**Spec:** `docs/superpowers/specs/2026-12-11-administration-daily-workspace-design.md`

## Global Constraints

- Preserve all existing sales, payment, treasury, cost, payroll, purchase and E-cheq history.
- Administration has exactly four primary routes: `/administration`, `/administration/results`, `/administration/treasury`, `/administration/obligations`.
- Cost, payment, obligation and treasury movement remain separate records even when created by one UI action.
- All writes are company-scoped, permission-checked, idempotent and auditable.
- Foreign currencies are displayed separately and never converted automatically.
- Insufficient funds warn and require explicit confirmation but do not block a payment or transfer.
- An obligation instrumented with an outgoing E-cheq is counted once, represented by the pending E-cheq.
- Recoverable VAT is excluded from managerial expense; non-recoverable VAT remains part of expense.
- Confirmed movements are reversed, never silently edited or deleted.
- Build the localhost version first; do not apply production migrations or publish until visual review is approved.

## Review Focus

- A double submission of an occasional expense must create exactly one cost and one payment/obligation.
- A partially paid obligation must reduce both account and pending balance by the same amount without closing the obligation.
- An E-cheq linked to an obligation must not duplicate the payable total before or after clearing.
- A USD account must not be included in the ARS available balance or ARS patrimony.
- Mobile overlays must scroll independently and prevent the page behind them from moving.

---

### Task 1: Persistence contract for occasional expenses and instrumented obligations

**Files:**
- Create via `supabase migration new administration_daily_workspace`: `supabase/migrations/<CLI-generated>_administration_daily_workspace.sql`
- Create: `apps/web/scripts/administration-daily-schema.test.mjs`
- Modify: `apps/web/src/lib/cost-obligations-fixture.ts`

**Interfaces:**
- Produces table `admin_occasional_expenses` keyed by `(empresa_id, request_id)` with `cost_id`, gross/net/VAT amounts, VAT treatment, detail, settlement state and optional obligation/movement links.
- Produces nullable `source_type` and `source_id` on `admin_outgoing_echeqs`, with one active instrument per source obligation.
- Preserves RLS company isolation and grants only `SELECT`, `INSERT`, and narrowly required `UPDATE` to `starlim_app`.

- [ ] **Step 1: Write the failing schema test**

Assert with PGlite that the generated migration creates the expense metadata, rejects cross-company access, enforces unique request IDs, and prevents two pending E-cheqs from instrumenting the same source obligation.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-daily-schema.test.mjs`

Expected: FAIL because the migration/table/columns do not exist.

- [ ] **Step 3: Generate and implement the additive migration**

Run `npx supabase migration new administration_daily_workspace`, then implement the schema, indexes, constraints, RLS, grants and comments. Do not backfill or mutate existing amounts.

- [ ] **Step 4: Run the schema test and advisors**

Run: `cd apps/web; node --test scripts/administration-daily-schema.test.mjs`

Run the available Supabase database advisors and verify no new security finding is introduced.

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): add daily workspace persistence`

### Task 2: Atomic administration commands

**Files:**
- Create: `apps/web/src/lib/administration-daily-core.ts`
- Create: `apps/web/src/lib/administration-daily-inputs.ts`
- Create: `apps/web/scripts/administration-daily-core.test.mjs`
- Modify: `apps/web/src/lib/finance.ts`
- Modify: `apps/web/src/lib/cost-obligations-core.ts`

**Interfaces:**
- Produces `createOccasionalExpense(tx, companyId, actorId, input, today)` where input includes `requestId`, `date`, `concept`, `detail`, `grossCents`, `vatRate`, `vatRecoverable`, settlement mode, account or due date.
- Produces `transferTreasuryFunds(tx, companyId, actorId, input)` with linked inflow/outflow and `allowNegativeConfirmed`.
- Produces `createTreasuryAccount(...)` and `updateTreasuryAccount(...)`; metadata edits never alter balance.
- Produces `instrumentObligationWithEcheq(...)` and makes the source obligation non-payable without deleting it.

- [ ] **Step 1: Write failing domain tests**

Cover: recoverable/non-recoverable VAT; paid vs pending expense; idempotent retry; partial obligation payment; negative-balance rejection until confirmation; confirmed negative balance; transfer balance neutrality; foreign-company account rejection; E-cheq de-duplication.

- [ ] **Step 2: Run the tests and verify RED**

Run: `cd apps/web; node --test scripts/administration-daily-core.test.mjs`

Expected: FAIL because the command functions are missing.

- [ ] **Step 3: Implement parsing and transactional commands**

Use integer cents at the domain boundary. Persist recognized cost as net when VAT is recoverable and gross otherwise; treasury/obligation always uses gross. Use one transaction and request ID for each compound operation.

- [ ] **Step 4: Run focused and existing lifecycle tests**

Run: `cd apps/web; node --test scripts/administration-daily-core.test.mjs scripts/cost-obligations.test.mjs scripts/administration-cash.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): add atomic daily finance commands`

### Task 3: Unified administration read models

**Files:**
- Create: `apps/web/src/lib/administration-daily-read.ts`
- Create: `apps/web/scripts/administration-daily-read.test.mjs`
- Modify: `apps/web/src/lib/admin-metrics.ts`
- Modify: `apps/web/src/lib/finance.ts`
- Modify: `apps/web/src/lib/cost-obligations-read.ts`

**Interfaces:**
- Produces `readAdministrationOverview(companyId, month, today): Promise<AdministrationOverview>`.
- Produces `readManagerialResults(companyId, month): Promise<ManagerialResults>`.
- Produces `readTreasuryWorkspace(companyId, period): Promise<TreasuryWorkspaceData>` grouped by currency.
- Produces `readUnifiedObligations(companyId, today): Promise<UnifiedObligationsData>` with salary, E-cheq, supplier, tax/service, occasional and manual rows.

- [ ] **Step 1: Write the failing read-model tests**

Assert exact totals for ARS patrimony, a separate USD balance, occasional VAT treatment, overdue/due-today/due-seven-day buckets, partial payments, and an instrumented obligation counted only as an E-cheq.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-daily-read.test.mjs`

Expected: FAIL because the read model does not exist.

- [ ] **Step 3: Implement read models from current sources**

Reuse canonical sales, account, stock, payment and cost SQL. Return money as numbers at the UI boundary but aggregate in PostgreSQL numeric/integer cents. Include source labels and links for every actionable item.

- [ ] **Step 4: Run focused regression tests**

Run: `cd apps/web; node --test scripts/administration-daily-read.test.mjs scripts/administration-v2.test.mjs scripts/administration-cash.test.mjs`

Expected: PASS after updating only assertions intentionally superseded by the new navigation.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): add unified financial read models`

### Task 4: Navigation shell and dedicated routes

**Files:**
- Create: `apps/web/src/app/administration/layout.tsx`
- Create: `apps/web/src/app/administration/administration-nav.tsx`
- Create: `apps/web/src/app/administration/results/page.tsx`
- Create: `apps/web/src/app/administration/treasury/page.tsx`
- Modify: `apps/web/src/lib/navigation.ts`
- Modify: `apps/web/next.config.ts`
- Create: `apps/web/scripts/administration-daily-navigation.test.mjs`

**Interfaces:**
- Produces a shared Administration layout with month-preserving links and permission-aware entries.
- Redirects legacy `?view=` and old finance routes to the new dedicated routes without losing valid `month`.

- [ ] **Step 1: Write the failing navigation test**

Assert exactly four Administration destinations, real hrefs suitable for new tabs, legacy redirects, and absence of standalone Control/Patrimonio menu items.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-daily-navigation.test.mjs`

- [ ] **Step 3: Implement the shared layout, routes and redirects**

Keep authorization server-side. The layout may omit an unauthorized destination but must never expose its data.

- [ ] **Step 4: Run the navigation and access tests**

Run: `cd apps/web; node --test scripts/administration-daily-navigation.test.mjs scripts/administration-v2.test.mjs scripts/static.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `refactor(administration): simplify module navigation`

### Task 5: Results workspace and occasional-expense flow

**Files:**
- Create: `apps/web/src/app/administration/results/results-workspace.tsx`
- Create: `apps/web/src/app/administration/results/occasional-expense-panel.tsx`
- Create: `apps/web/src/app/administration/results/actions.ts`
- Create: `apps/web/scripts/administration-results-ui.test.mjs`
- Modify: `apps/web/src/app/administration/results/page.tsx`

**Interfaces:**
- Consumes `readManagerialResults` and `createOccasionalExpense`.
- Produces the waterfall `ventas − mercadería − recurrentes − ocasionales = resultado`, plus inline creation and recurring-cost management.

- [ ] **Step 1: Write failing UI-contract tests**

Assert the heading `Resultado gerencial del período`, the six-line result sequence, `+ Gasto ocasional`, required detail, VAT controls, paid/pending branches, and absence of `Condiciones de cierre` or external simple-action links.

- [ ] **Step 2: Run the UI test and verify RED**

Run: `cd apps/web; node --test scripts/administration-results-ui.test.mjs`

- [ ] **Step 3: Implement the server page, panel and action**

Return validation failures in the panel without redirecting. On success, revalidate all four Administration routes and show one confirmation message.

- [ ] **Step 4: Run focused tests and lint**

Run: `cd apps/web; node --test scripts/administration-results-ui.test.mjs scripts/administration-daily-core.test.mjs && npx eslint src/app/administration/results src/lib/administration-daily-core.ts`

Expected: PASS with no lint errors.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): rebuild managerial results`

### Task 6: Treasury workspace

**Files:**
- Create: `apps/web/src/app/administration/treasury/treasury-workspace.tsx`
- Create: `apps/web/src/app/administration/treasury/account-panel.tsx`
- Create: `apps/web/src/app/administration/treasury/movement-panel.tsx`
- Create: `apps/web/src/app/administration/treasury/transfer-panel.tsx`
- Create: `apps/web/src/app/administration/treasury/actions.ts`
- Create: `apps/web/scripts/administration-treasury-ui.test.mjs`
- Modify: `apps/web/src/app/administration/treasury/page.tsx`

**Interfaces:**
- Consumes `readTreasuryWorkspace`, account commands, `createCashMovement`, and `transferTreasuryFunds`.
- Produces account cards, filters, inline add/edit account, manual outflow and transfer flows.

- [ ] **Step 1: Write failing treasury UI tests**

Assert separate totals by currency, account balance/activity, automatic customer-payment sources, metadata-only editing, manual outflow, transfer neutrality, and explicit negative-balance confirmation.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-treasury-ui.test.mjs`

- [ ] **Step 3: Implement the treasury workspace and actions**

Keep reconciliation collapsed under each account as secondary information. Filters operate without dropping the selected month.

- [ ] **Step 4: Run treasury regressions and lint**

Run: `cd apps/web; node --test scripts/administration-treasury-ui.test.mjs scripts/administration-cash.test.mjs scripts/administration-daily-core.test.mjs && npx eslint src/app/administration/treasury`

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): rebuild treasury workspace`

### Task 7: Unified obligations workspace

**Files:**
- Replace: `apps/web/src/app/administration/obligations/page.tsx`
- Create: `apps/web/src/app/administration/obligations/obligations-workspace.tsx`
- Create: `apps/web/src/app/administration/obligations/payment-panel.tsx`
- Create: `apps/web/src/app/administration/obligations/actions.ts`
- Create: `apps/web/scripts/administration-obligations-ui.test.mjs`

**Interfaces:**
- Consumes `readUnifiedObligations`, `payCostObligation`, supplier payment services and `settleOutgoingEcheq`.
- Produces one filterable list and an inline partial/full payment flow for every supported obligation type.

- [ ] **Step 1: Write failing obligations UI tests**

Assert summary buckets, all required obligation types, source labels, partial amount input, account selection, residual preview, E-cheq debit semantics, and no redirect to auxiliary payment pages.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-obligations-ui.test.mjs`

- [ ] **Step 3: Implement unified rendering and typed server actions**

Dispatch payment by obligation type on the server. Require expected paid amount/request ID for concurrency and negative-balance confirmation when needed.

- [ ] **Step 4: Run lifecycle regressions and lint**

Run: `cd apps/web; node --test scripts/administration-obligations-ui.test.mjs scripts/cost-obligations.test.mjs scripts/administration-daily-read.test.mjs && npx eslint src/app/administration/obligations`

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): unify daily obligations`

### Task 8: Executive Administration overview

**Files:**
- Replace: `apps/web/src/app/administration/page.tsx`
- Create: `apps/web/src/app/administration/overview-workspace.tsx`
- Create: `apps/web/scripts/administration-overview-ui.test.mjs`

**Interfaces:**
- Consumes `readAdministrationOverview`.
- Produces the control/patrimony summary, actionable priorities, source links and current-position disclosure.

- [ ] **Step 1: Write the failing overview UI test**

Assert the six primary values, priorities ordered by urgency, clickable origins, current-position date, no empty decorative cards, and no standalone closing-conditions widget.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-overview-ui.test.mjs`

- [ ] **Step 3: Implement the overview**

Render only permitted values. If a source is unavailable, show a precise data-quality message rather than zero.

- [ ] **Step 4: Run focused tests and lint**

Run: `cd apps/web; node --test scripts/administration-overview-ui.test.mjs scripts/administration-daily-read.test.mjs && npx eslint src/app/administration/page.tsx src/app/administration/overview-workspace.tsx`

Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat(administration): add executive daily overview`

### Task 9: Responsive behavior, removal and full verification

**Files:**
- Create: `apps/web/scripts/administration-responsive.test.mjs`
- Modify: `apps/web/src/app/administration/**/*.tsx`
- Delete after replacement: `apps/web/src/app/administration/administration-demo.tsx`
- Delete after replacement: `apps/web/src/app/administration/treasury-workspace.tsx`
- Delete or redirect obsolete Administration-only auxiliary UI components after confirming no imports remain.

**Interfaces:**
- Produces the reviewed localhost build and leaves no second Administration implementation active.

- [ ] **Step 1: Write the failing responsive contract test**

Assert scrollable mobile panels, background scroll locking, card conversion for wide tables, visible primary actions, dialog labels and focusable close controls.

- [ ] **Step 2: Run the test and verify RED**

Run: `cd apps/web; node --test scripts/administration-responsive.test.mjs`

- [ ] **Step 3: Implement responsive/accessibility behavior and remove dead UI**

Confirm `rg` finds no imports of removed components and old routes redirect to a new workspace.

- [ ] **Step 4: Verify the whole feature**

Run: `cd apps/web; node --test scripts/administration-*.test.mjs scripts/cost-obligations.test.mjs scripts/operating-cost-schedule.test.mjs`

Run: `cd apps/web; npm test`

Run: `cd apps/web; npm run build`

Run: `git diff --check`

Expected: focused tests, full suite and production build pass; any known unrelated hang/failure is reported by exact test name and not hidden.

- [ ] **Step 5: Inspect localhost manually**

Verify desktop and mobile flows for: occasional paid expense, occasional pending expense, account edit, negative-balance warning, transfer, partial obligation payment, E-cheq debit and cross-route totals. Do not create production data.

- [ ] **Step 6: Commit the reviewed local package**

Commit message: `feat(administration): complete daily workspace redesign`

### Task 10: Approved production release

**Files:**
- Modify only release metadata if required by the repository.

**Interfaces:**
- Consumes the user's explicit approval of the localhost preview.
- Produces migrated and deployed production with post-deploy verification.

- [ ] **Step 1: Capture pre-release production totals**

Record counts and hashes/totals for costs, obligations, obligation payments, treasury movements, outgoing E-cheqs and account balances.

- [ ] **Step 2: Apply the reviewed additive migration**

Apply once to the linked Supabase project. Re-run advisors and a tenant-isolation query.

- [ ] **Step 3: Deploy the exact reviewed commit**

Push to the production branch and wait for Vercel health/readiness.

- [ ] **Step 4: Perform read-only production verification**

Confirm the four routes load, totals match pre-release sources, no historical counts changed, and old URLs redirect correctly.

- [ ] **Step 5: Report the release**

Include commit, migration, checks, any unrelated warning and links to the four production routes.
