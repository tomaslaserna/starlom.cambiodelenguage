# Vendor Profile Source Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every seller-profile KPI agree with its operational source, expose the seller's own monthly sales, and link each KPI to the underlying workflow.

**Architecture:** `getVendorProfileDashboard` will use delivered sales joined through `clients.origin_seller_id` for sales ownership and the same mission-state rules used by the sales engine for repurchase. The page will render links around existing stat cards and a focused monthly-own-sales table without changing commission calculations.

**Tech Stack:** Next.js 16, React, TypeScript, PostgreSQL, Node test runner, Tailwind CSS.

**Spec:** `docs/superpowers/specs/2026-12-10-vendor-profile-source-links-design.md`

## Global Constraints

- Monthly sales ownership is `clients.origin_seller_id`, not sale operator, assigned seller, or commission eligibility.
- Monthly sales totals are gross totals including VAT, matching the sales race.
- Repurchase count must equal visible missions in `tab=recompra` after mission-state filtering.
- Commission calculations remain unchanged.
- No schema migration or new dependency.

## Review Focus

- A non-commissionable owner such as Augusto or Lucas must still see owned delivered sales.
- Two valid quotes for one client must count as one `Clientes con presupuesto` and two `Presupuestos vigentes`.
- A rejected or future-rescheduled repurchase must not remain in the profile count.
- A delivered sale without a client or owner must not be attributed to a seller.
- Empty monthly sales must render a useful empty state without breaking links.

---

### Task 1: Align dashboard metrics with operational sources

**Files:**
- Modify: `apps/web/src/lib/vendor-profile.ts`
- Test: `apps/web/scripts/vendor-profile-data.test.mjs`

**Interfaces:**
- Produces: `VendorOwnSaleRow` and `VendorProfileDashboard.ownSalesThisMonth`.
- Produces: KPI values sourced from delivered owner sales and visible repurchase missions.

- [ ] **Step 1: Write failing data-source tests**

Assert that the profile query uses `clients.origin_seller_id`, delivered status, current month and `sales.total_amount`, and that it does not derive `monthSales` from `vendor_commission_entries`. Assert that repurchase visibility applies the same mission-state rules as `buildCrmMissions`.

- [ ] **Step 2: Run the tests and verify RED**

Run: `node --test scripts/vendor-profile-data.test.mjs`

Expected: FAIL because own monthly sales and mission-state filtering are not exposed.

- [ ] **Step 3: Implement the minimal dashboard changes**

Add `VendorOwnSaleRow = { saleId; saleNumber; clientId; clientName; deliveredOn; grossTotal }`. Query delivered current-month sales by `c.origin_seller_id = $2::uuid`, map them to `ownSalesThisMonth`, and derive `monthSales` and `monthSalesCount` from those rows. Apply the sales-engine mission-state visibility rule when deriving `customersToRepurchase`.

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run: `node --test scripts/vendor-profile-data.test.mjs`

Expected: PASS.

- [ ] **Step 5: Commit the data correction**

```bash
git add apps/web/src/lib/vendor-profile.ts apps/web/scripts/vendor-profile-data.test.mjs
git commit -m "fix(sales-profile): align KPIs with operational sources"
```

### Task 2: Add traceable KPI navigation and own-sales detail

**Files:**
- Create: `apps/web/src/app/sales-engine/profile/vendor-own-sales-table.tsx`
- Modify: `apps/web/src/app/sales-engine/profile/page.tsx`
- Modify: `apps/web/scripts/vendor-profile-ui.test.mjs`

**Interfaces:**
- Consumes: `VendorProfileDashboard.ownSalesThisMonth` from Task 1.
- Produces: clickable KPI cards and `VendorOwnSalesTable({ rows })`.

- [ ] **Step 1: Write failing UI tests**

Assert the eight KPI destinations, the label `Clientes con presupuesto`, the distinction between clients and quotes, and the table columns `Fecha`, `Pedido`, `Cliente`, and `Total` with links to `/orders/{saleId}/edit`.

- [ ] **Step 2: Run the tests and verify RED**

Run: `node --test scripts/vendor-profile-ui.test.mjs`

Expected: FAIL because cards are static and the own-sales table does not exist.

- [ ] **Step 3: Implement navigable cards**

Wrap each `StatCard` in a focus-visible, accessible `Link` using these destinations: `/customers`, `/sales`, `/sales-engine?tab=recompra`, and `/sales-engine?tab=presupuestos`. Preserve selected seller context only where the destination supports it.

- [ ] **Step 4: Implement `VendorOwnSalesTable`**

Render current-month owned sales, sorted newest first, with an empty state and direct order links. Place it after the KPI grid and before commission detail so owned sales remain distinct from commissions.

- [ ] **Step 5: Run focused UI tests and verify GREEN**

Run: `node --test scripts/vendor-profile-ui.test.mjs scripts/vendor-profile-data.test.mjs`

Expected: PASS.

- [ ] **Step 6: Commit the traceable UI**

```bash
git add apps/web/src/app/sales-engine/profile/page.tsx apps/web/src/app/sales-engine/profile/vendor-own-sales-table.tsx apps/web/scripts/vendor-profile-ui.test.mjs
git commit -m "feat(sales-profile): link KPIs and list owned sales"
```

### Task 3: Verify the complete profile and publish

**Files:**
- Verify only: changed files from Tasks 1 and 2.

**Interfaces:**
- Consumes: completed profile implementation.
- Produces: a production-ready commit on `main`.

- [ ] **Step 1: Run focused and full verification**

Run: `node --test scripts/vendor-profile-data.test.mjs scripts/vendor-profile-ui.test.mjs`

Run: `npm test`

Run: `npx eslint src/lib/vendor-profile.ts src/app/sales-engine/profile/page.tsx src/app/sales-engine/profile/vendor-own-sales-table.tsx scripts/vendor-profile-data.test.mjs scripts/vendor-profile-ui.test.mjs`

Run: `npm run build`

Expected: all commands exit 0.

- [ ] **Step 2: Inspect the final diff**

Run: `git diff --check && git status --short`

Expected: no whitespace errors and only intended files staged or modified.

- [ ] **Step 3: Push and verify deployment**

Push the completed commits to `main` and wait for the Vercel commit status to report `success`.

