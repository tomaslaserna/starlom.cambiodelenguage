# Administration Contracts, Payroll and E-cheqs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the daily Administration circuit for payroll, recurring contracts, supplier current accounts, outgoing E-cheqs, treasury and automatic reminders without reintroducing legacy approvals.

**Architecture:** Keep each economic source authoritative and materialize only the operational obligation that is due. Reuse `admin_cost_obligations` for confirmed debt, `admin_outgoing_echeqs` for the financial instrument and `admin_treasury_movements` only for real cash movement; focused domain modules coordinate transitions in one database transaction. Calendar and push are derived from source status with deterministic keys so readings and cron retries cannot duplicate work.

**Tech Stack:** Next.js App Router, React 19, TypeScript, PostgreSQL/Supabase, `pg`, Zod, Node test runner, PGlite fixtures, Web Push, Vercel cron.

**Spec:** `docs/superpowers/specs/2026-12-14-administration-contracts-payroll-echeqs-design.md`

## Global Constraints

- Contract adjustments and indexation are manual; no IPC, percentage or formula is calculated automatically.
- Contract history, paid installments, issued E-cheqs and treasury movements are immutable; corrections use audited reversals.
- Contract obligations materialize only inside the 30-day operational window and are idempotent by company, contract and installment number.
- A backdated contract starts at the next installment explicitly declared unpaid; it never creates historical debt automatically.
- Loan installments split principal and interest; only interest affects Results.
- Issuing an E-cheq does not reduce cash; clearing it produces exactly one treasury outflow.
- Supplier E-cheq allocations must equal the instrument total, remain in one currency and cannot create a supplier advance in version one.
- Cancelling or rejecting an uncleared supplier E-cheq restores exactly the commercial debt it settled.
- Salary estimates are not debt until confirmed; early payment requires an explicit confirmation of the earned period.
- Do not route any new action through `app_solicitudes` or the legacy approvals screen.
- All new tables and writes are company-scoped, RLS-protected and permission-checked on the server.
- Existing unrelated worktree changes and user-owned generated files must remain untouched.

## Review Focus

- Two simultaneous retries of salary confirmation, installment materialization or E-cheq issuance must create one economic effect, not two.
- Dates on the 29th, 30th or 31st must clamp to the last day of shorter months without drifting the following installment.
- A supplier E-cheq cancellation after partial/changed purchase state must either reverse the exact recorded allocations or fail atomically with an actionable message.
- USD and ARS obligations/instruments must never be added, paid or allocated across currencies without an explicit conversion flow.
- A source resolved between event discovery and push delivery must not receive a stale reminder; overdue events repeat only on the five-day cadence.

---

## File Structure

- `apps/web/src/lib/contract-schedule.ts`: pure monthly schedule and revision selection.
- `apps/web/src/lib/administration-contracts.ts`: transactional contract CRUD, installment materialization and obligation links.
- `apps/web/src/lib/salary-obligations.ts`: confirm/confirm-and-pay salary commands.
- `apps/web/src/lib/supplier-echeqs.ts`: issue, allocate, reject and cancel supplier E-cheqs.
- `apps/web/src/lib/administration-calendar-signals.ts`: derived Administration calendar/push signals and deterministic keys.
- `apps/web/src/app/administration/contracts/*`: Contracts route, server actions and workspace.
- Existing Administration readers/actions remain orchestration boundaries; business rules stay in the focused library modules above.

### Task 1: Persistence and database invariants

**Files:**
- Create: `supabase/migrations/<timestamp>_administration_contracts_supplier_echeqs.sql`
- Create: `apps/web/scripts/administration-contracts-migration.test.mjs`
- Create: `apps/web/scripts/supplier-echeqs-migration.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: existing `admin_cost_obligations`, `admin_outgoing_echeqs`, `purchases`, `suppliers`, `profiles` and company-scoped RLS conventions.
- Produces: tables `admin_contracts`, `admin_contract_revisions`, `admin_contract_installments`, `admin_outgoing_echeq_allocations`; unique keys `(empresa_id, contract_id, installment_number)` and `(empresa_id, echeq_id, purchase_id)`; compound company-scoped foreign keys; timestamps and creator/audit columns.

- [ ] **Step 1: Write failing migration tests** asserting table/column presence, allowed contract and installment states, positive money checks, principal plus interest equality, unique installment identity, allocation uniqueness, same-company foreign keys, RLS enabled and `starlim_app` grants restricted to required operations.
- [ ] **Step 2: Run `node --test scripts/administration-contracts-migration.test.mjs scripts/supplier-echeqs-migration.test.mjs` from `apps/web`** and verify it fails because the migration and tables do not exist.
- [ ] **Step 3: Generate the migration** with `supabase migration new administration_contracts_supplier_echeqs`, then implement the four tables, indexes, constraints, RLS policies and grants. Store all monetary components as integer cents and currency as a three-letter code; add `source_type/source_id` linkage without changing existing E-cheq rows.
- [ ] **Step 4: Add the two tests to a focused `test:administration-commitments` package script** and rerun it; expect all migration assertions to pass.
- [ ] **Step 5: Run Supabase migration lint/advisor checks** against a disposable/local database and confirm no missing RLS or unindexed foreign-key warning is introduced.
- [ ] **Step 6: Commit** with `git commit -m "add administration commitment schema"`.

### Task 2: Salary confirmation and direct payment

**Files:**
- Create: `apps/web/src/lib/salary-obligations.ts`
- Create: `apps/web/src/app/administration/obligations/salary-payment-panel.tsx`
- Create: `apps/web/scripts/salary-obligations.test.mjs`
- Modify: `apps/web/src/app/administration/obligations/actions.ts`
- Modify: `apps/web/src/app/administration/obligations/obligations-workspace.tsx`
- Modify: `apps/web/src/app/administration/obligations/state.ts`
- Modify: `apps/web/scripts/administration-obligations-ui.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: `payCostObligation(...)`, existing salary projections from `admin-metrics.ts`, treasury overdraft challenge and permissions `ADMIN_ACCOUNTS_PAYABLE_WRITE_PERMISSION`, `ADMIN_TREASURY_WRITE_PERMISSION`, `ADMIN_SALARIES_WRITE_PERMISSION`.
- Produces: `confirmSalaryObligation(tx, companyId, actor, input, today): Promise<{ obligationId: string; paidCents: number }>` where input contains `salaryCostId`, `period`, `amountCents`, `expectedBaseCents`, `note`, `requestId`, optional payment data and `earlyPaymentConfirmed`.

- [ ] **Step 1: Write failing domain tests** for confirm-only, confirm-and-pay, partial payment, retry idempotency, changed estimate, mandatory variance note, explicit early-payment confirmation and same-currency account validation.
- [ ] **Step 2: Run `node --test scripts/salary-obligations.test.mjs`** and verify failures identify the missing command.
- [ ] **Step 3: Implement `confirmSalaryObligation`** as one transaction: lock the salary source/period, upsert exactly one `admin_cost_obligations` row, optionally call the cost-obligation payment path, and return the existing result on an identical retry.
- [ ] **Step 4: Add `confirmSalaryAction(state, formData)`** in `obligations/actions.ts`; parse values, enforce all three permissions for payment, preserve the overdraft confirmation path, revalidate Administration and never create a legacy request.
- [ ] **Step 5: Write the failing UI test** asserting a projected `sueldo` row says `Sueldo correspondiente a <month>`, offers `Confirmar como obligación` and `Confirmar y pagar`, exposes the period, and shows the early-payment warning when applicable.
- [ ] **Step 6: Implement `SalaryPaymentPanel` and wire it only for salary projections** while confirmed salary obligations continue through `PaymentPanel`; keep errors inside a scrollable, responsive panel.
- [ ] **Step 7: Run `node --test scripts/salary-obligations.test.mjs scripts/administration-obligations-ui.test.mjs scripts/cost-obligations.test.mjs scripts/administration-server-actions.test.mjs`** and expect all tests to pass.
- [ ] **Step 8: Commit** with `git commit -m "complete salary obligation payments"`.

### Task 3: Contract schedule and transactional domain

**Files:**
- Create: `apps/web/src/lib/contract-schedule.ts`
- Create: `apps/web/src/lib/administration-contracts.ts`
- Create: `apps/web/scripts/contract-schedule.test.mjs`
- Create: `apps/web/scripts/administration-contracts.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `buildContractSchedule(input: ContractScheduleInput): ContractScheduleItem[]`; `materializeDueContractInstallments(tx, companyId, actor, throughDate): Promise<{ created: number; existing: number }>`; `createContract`, `reviseContract`, `cancelContract` and `readContracts` with exported input/row types.
- `ContractScheduleItem` contains `number`, `period`, `dueDate`, `amountCents`, `principalCents`, `interestCents`, `currency`; the schedule starts at explicit `firstDueDate`/`nextUnpaidNumber` and clamps each month independently.

- [ ] **Step 1: Write failing schedule tests** for six monthly installments, January 31 clamping through February and March, leap year, explicit next-unpaid number, manual revision starting at a future installment, loan component equality and no generated history before the declared start.
- [ ] **Step 2: Run `node --test scripts/contract-schedule.test.mjs`** and verify the module is missing.
- [ ] **Step 3: Implement the pure schedule builder** with no database or timezone dependency; reject zero/negative totals, mixed currency and principal/interest mismatch.
- [ ] **Step 4: Write failing PGlite/domain tests** for create/read, 30-day materialization boundary, two concurrent materializer calls, update of a future revision, refusal to alter paid/instrumented installments, cancellation preserving history and Results treatment flags.
- [ ] **Step 5: Run `node --test scripts/administration-contracts.test.mjs`** and verify it fails on missing commands.
- [ ] **Step 6: Implement the transactional contract module** using the unique database keys for concurrency, creating one linked `admin_cost_obligations` row per materialized installment and marking contracts final only after the last installment has no balance.
- [ ] **Step 7: Run both new test files** and expect all schedule and domain tests to pass.
- [ ] **Step 8: Commit** with `git commit -m "add recurring contract domain"`.

### Task 4: Contracts workspace and Administration navigation

**Files:**
- Create: `apps/web/src/app/administration/contracts/page.tsx`
- Create: `apps/web/src/app/administration/contracts/actions.ts`
- Create: `apps/web/src/app/administration/contracts/contracts-workspace.tsx`
- Create: `apps/web/src/app/administration/contracts/contract-panel.tsx`
- Create: `apps/web/scripts/administration-contracts-ui.test.mjs`
- Modify: `apps/web/src/app/administration/administration-routes.ts`
- Modify: `apps/web/src/lib/navigation.ts`
- Modify: `apps/web/scripts/administration-daily-navigation.test.mjs`

**Interfaces:**
- Consumes: Task 3 CRUD/read/materialization functions and existing `AdministrationNavLink` month preservation.
- Produces: route `/administration/contracts`, server actions `createContractAction`, `reviseContractAction`, `cancelContractAction`; responsive list and 360 panel with filters, schedule and history.

- [ ] **Step 1: Write failing navigation/UI tests** for the fifth Administration tab, right-click/open-in-new-tab-compatible links, active/attention counts, required create fields, loan capital/interest inputs, manual revision effective installment and no automatic index field.
- [ ] **Step 2: Run `node --test scripts/administration-contracts-ui.test.mjs scripts/administration-daily-navigation.test.mjs`** and verify it fails on the absent route.
- [ ] **Step 3: Add `contracts` to `administrationPaths` and the Administration children in `navigation.ts`**, preserving the selected month query parameter through `AdministrationNavLink`.
- [ ] **Step 4: Implement the server page/actions** with obligations permissions, safe action-state errors, request IDs and no redirect to approvals.
- [ ] **Step 5: Implement the responsive workspace** showing active contracts, monthly committed amount, upcoming due dates, contracts ending soon and incomplete contracts; expose search/type/counterparty/status filters and the full schedule/history panel.
- [ ] **Step 6: Run the two UI/navigation tests plus `npm run build`**; expect passing tests and a successful Next.js compilation.
- [ ] **Step 7: Commit** with `git commit -m "add administration contracts workspace"`.

### Task 5: Obligations, Results and materialization integration

**Files:**
- Modify: `apps/web/src/lib/administration-daily-read.ts`
- Modify: `apps/web/src/lib/admin-metrics.ts`
- Modify: `apps/web/src/lib/monthly-cost-ledger.ts`
- Modify: `apps/web/src/app/administration/obligations/obligations-workspace.tsx`
- Modify: `apps/web/src/app/administration/results/results-workspace.tsx`
- Create: `apps/web/scripts/contract-accounting-integration.test.mjs`
- Modify: `apps/web/scripts/administration-daily-read.test.mjs`
- Modify: `apps/web/scripts/administration-results-ui.test.mjs`

**Interfaces:**
- Consumes: `materializeDueContractInstallments(...)` and installment treatment values `expense`, `debt_amortization`, `financial_only`.
- Produces: unified obligation rows with `source: "contrato"`, contract/instalment identifiers and links; Results contribution equal to full installment for expense contracts, interest only for loans, zero for financial-only contracts.

- [ ] **Step 1: Write failing accounting integration tests** proving an installment appears once in Obligations, paying it updates its balance, a loan principal never enters Results, interest does, expense contracts enter once, and a financial-only contract enters zero.
- [ ] **Step 2: Run `node --test scripts/contract-accounting-integration.test.mjs scripts/administration-daily-read.test.mjs scripts/administration-results-ui.test.mjs`** and verify the new source is absent.
- [ ] **Step 3: Invoke idempotent materialization before current-period reads** and map linked obligations into the unified reader with a direct `/administration/contracts` source link.
- [ ] **Step 4: Extend Results/monthly ledger queries** using the installment treatment and component cents; avoid adding the corresponding linked cost obligation a second time.
- [ ] **Step 5: Add `contrato` to the supported payment sources** so direct and partial payments reuse the existing payment panel and treasury safeguards.
- [ ] **Step 6: Run `node --test scripts/contract-accounting-integration.test.mjs scripts/administration-daily-read.test.mjs scripts/administration-results-ui.test.mjs scripts/administration-daily-core.test.mjs scripts/monthly-cost-readers.test.mjs`** and expect all tests to pass.
- [ ] **Step 7: Commit** with `git commit -m "integrate contracts with obligations and results"`.

### Task 6: Supplier E-cheq lifecycle and current account

**Files:**
- Create: `apps/web/src/lib/supplier-echeqs.ts`
- Create: `apps/web/scripts/supplier-echeqs.test.mjs`
- Modify: `apps/web/src/lib/administration-daily-core.ts`
- Modify: `apps/web/src/lib/finance.ts`
- Modify: `apps/web/src/lib/supplier-detail.ts`
- Modify: `apps/web/scripts/supplier-360-detail.test.mjs`

**Interfaces:**
- Consumes: open purchases/current-account conventions from `supplier-payments-core.ts`, existing `settleOutgoingEcheq(...)`, treasury account locking and balance validation.
- Produces: `proposeSupplierEcheqAllocations(tx, companyId, supplierId, amountCents, currency)`; `issueSupplierEcheq(tx, companyId, actor, input)`; `reverseSupplierEcheq(tx, companyId, actor, input)`; allocation rows preserved as the reversal source of truth.

- [ ] **Step 1: Write failing lifecycle tests** for FIFO proposal, operator-edited allocation, exact-total enforcement, excess blocked, currency mismatch blocked, issuance reducing each selected purchase/current-account debt without treasury movement, retry idempotency, clearing one bank outflow, rejection/cancellation restoring exact allocations and concurrent issuance protection.
- [ ] **Step 2: Run `node --test scripts/supplier-echeqs.test.mjs`** and verify failures identify the missing module.
- [ ] **Step 3: Implement proposal and issuance** in one transaction: lock supplier and purchases, validate expected open cents, insert one E-cheq plus allocation rows, record the commercial settlement in the existing supplier ledger, and create no `admin_treasury_movements` row.
- [ ] **Step 4: Implement reversal and clearing integration** so cancellation/rejection restores purchase balances from immutable allocations and clearing reuses the existing settlement command without changing supplier debt again.
- [ ] **Step 5: Extend supplier detail read models** with direct payments, applied outgoing E-cheqs, pending debit instruments and reversed instruments; preserve the current total balance formula.
- [ ] **Step 6: Run `node --test scripts/supplier-echeqs.test.mjs scripts/supplier-payments.test.mjs scripts/supplier-360-detail.test.mjs scripts/administration-daily-core.test.mjs`** and expect all tests to pass.
- [ ] **Step 7: Commit** with `git commit -m "add supplier echeq settlement lifecycle"`.

### Task 7: E-cheq controls in Obligations, Treasury and supplier 360

**Files:**
- Create: `apps/web/src/app/administration/obligations/echeq-panel.tsx`
- Create: `apps/web/src/app/administration/obligations/echeq-list.tsx`
- Modify: `apps/web/src/app/administration/obligations/actions.ts`
- Modify: `apps/web/src/app/administration/obligations/obligations-workspace.tsx`
- Modify: `apps/web/src/app/administration/treasury/treasury-workspace.tsx`
- Modify: `apps/web/src/app/suppliers/[id]/page.tsx`
- Create: `apps/web/scripts/supplier-echeqs-ui.test.mjs`
- Modify: `apps/web/scripts/administration-obligations-ui.test.mjs`
- Modify: `apps/web/scripts/administration-treasury-ui.test.mjs`

**Interfaces:**
- Consumes: Task 6 proposal/issue/reverse functions and Task 1 allocation records.
- Produces: `issueSupplierEcheqAction`, `reverseOutgoingEcheqAction`; reviewable purchase allocation form and E-cheq list/filter with direct source links.

- [ ] **Step 1: Write failing UI/action tests** for `Pagar con E-cheq` from supplier 360, editable FIFO distribution, exact-total error, issue confirmation, issued/accepted/debited/rejected/cancelled statuses, direct-debit action and no approvals redirect.
- [ ] **Step 2: Run `node --test scripts/supplier-echeqs-ui.test.mjs scripts/administration-obligations-ui.test.mjs scripts/administration-treasury-ui.test.mjs`** and verify missing controls.
- [ ] **Step 3: Implement server actions** with obligations plus treasury permissions for issuance, treasury permission for debit, safe inline errors, request IDs and path revalidation.
- [ ] **Step 4: Implement the allocation panel and E-cheq list** in responsive, scroll-safe dialogs; show beneficiary, provider, number, bank, debit date, amount, linked purchases and current state.
- [ ] **Step 5: Add the supplier 360 current-account blocks** and entry point while keeping direct payment available.
- [ ] **Step 6: Run the three UI tests and `npm run build`**; expect passing tests and successful compilation.
- [ ] **Step 7: Commit** with `git commit -m "add outgoing echeq administration controls"`.

### Task 8: Derived calendar activities and push reminders

**Files:**
- Create: `apps/web/src/lib/administration-calendar-signals.ts`
- Create: `apps/web/scripts/administration-calendar-signals.test.mjs`
- Modify: `apps/web/src/lib/calendar-activities.ts`
- Modify: `apps/web/src/lib/push-notification-events.ts`
- Modify: `apps/web/scripts/calendar-activities-domain.test.mjs`
- Modify: `apps/web/scripts/calendar-push-events.test.mjs`
- Modify: `apps/web/scripts/push-event-deduplication.test.mjs`

**Interfaces:**
- Produces: `listAdministrationCalendarSignals(session, range): Promise<CalendarActivity[]>` and `listAdministrationPushSignals(now): Promise<PushEvent[]>`; event keys include company, source type, source ID, milestone and cadence date.
- Consumes: open contract installments, contract end dates, open salary obligations, open E-cheqs and permission-bearing active profiles.

- [ ] **Step 1: Write failing signal tests** for contract reminders at seven days and due day, E-cheqs at three days and due day, contract end at 30 days, salary on due day, direct links, source-specific recipients, resolved-source suppression and five-day overdue repetition.
- [ ] **Step 2: Add concurrency/staleness tests** proving repeated reads return the same event key, a cron retry is deduplicated, and a source closed after discovery is skipped before delivery.
- [ ] **Step 3: Run `node --test scripts/administration-calendar-signals.test.mjs scripts/calendar-push-events.test.mjs scripts/push-event-deduplication.test.mjs`** and verify the new signals are absent.
- [ ] **Step 4: Implement the signal reader** as derived rows rather than persistent manual tasks; map them into the existing calendar shape and resolve recipients by Obligations or Treasury write permission as specified.
- [ ] **Step 5: Merge the signals into calendar and push readers** while retaining existing user-created activities and delivery reservation; recheck source openness immediately before returning each push event.
- [ ] **Step 6: Run `npm run test:calendar && npm run test:push`** and expect all calendar/push suites to pass with no duplicate delivery.
- [ ] **Step 7: Commit** with `git commit -m "add administration calendar and push signals"`.

### Task 9: End-to-end verification, production migration and release

**Files:**
- Modify only if verification reveals a scoped defect: files introduced in Tasks 1–8.
- Test: all focused Administration, supplier, calendar and push scripts.

**Interfaces:**
- Consumes: every task above.
- Produces: deployed, migration-compatible feature with no historical backfill and a verified AFASON simulation.

- [ ] **Step 1: Run focused suites**: `npm run test:administration-commitments`, `node --test scripts/administration-*.test.mjs scripts/contract-*.test.mjs scripts/salary-obligations.test.mjs scripts/supplier-*.test.mjs`, `npm run test:calendar`, and `npm run test:push`; require zero failures.
- [ ] **Step 2: Run `npm run lint` and `npm run build`** from `apps/web`; require successful exit. If repository-wide lint has pre-existing failures, record them and run ESLint on every changed TypeScript/TSX file with zero new failures.
- [ ] **Step 3: Apply the migration to the linked Supabase project** only after tests/build pass; verify tables, constraints, RLS policies and schema cache availability with read-only queries.
- [ ] **Step 4: Execute an isolated transaction/fixture simulation for AFASON**: issue an E-cheq across at least two open purchases, verify commercial debt falls and bank balance does not; roll back without creating a real instrument.
- [ ] **Step 5: Verify salary and contract scenarios in preview/local UI**: confirm a salary, materialize a six-installment loan, pay partially, inspect Results and confirm responsive dialogs.
- [ ] **Step 6: Verify reminders with a fixed clock** and a test subscription: correct recipient, readable title/body, deterministic key, no stale delivery.
- [ ] **Step 7: Review the branch diff for unrelated files and secrets**, confirm user-owned `apps/web/AGENTS.md`, `.tmp-fiscal-pdf/` and generated PDFs were not staged.
- [ ] **Step 8: Commit any verification-only fixes**, then publish to `main` and verify the production deployment and Administration routes return successfully.

## Self-review outcome

- Spec coverage: every design section maps to Tasks 1–9; no historical backfill, automatic indexation or supplier advances were added.
- Step scan: each task has one independently reviewable deliverable and an explicit red/green verification cycle.
- Type consistency: schedule, materializer, salary and E-cheq interfaces are defined once and consumed by later tasks under the same names.
- Review focus: all five high-risk cases have explicit tests in Tasks 2, 3, 6 and 8.
- Proportion: implementation bodies are intentionally omitted; the plan fixes interfaces, invariants and observable test results without transcribing the program.
