# Vendor Performance Score Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Incorporate a versioned 0–100 seller score, show its evidence in Seller Profile, and record La Criolla as a score-positive reactivation by Francisco without inventing a retroactive commission.

**Architecture:** Pure TypeScript functions own score math and qualification. PostgreSQL stores versioned policy, auditable portfolio events, snapshots, and contributions; a server-side reconciler builds official snapshots from delivered sales and settled payment evidence. The existing Seller Profile read model adds the current score and history without coupling score eligibility to commission eligibility.

**Tech Stack:** Next.js 16, React 19, TypeScript, PostgreSQL/Supabase, Node test runner, Vercel.

**Spec:** `docs/superpowers/specs/2026-12-09-vendor-score-design.md`

## Global Constraints

- Score range is 0–100 with weights acquisition 25%, reactivation 20%, portfolio development 30%, collections 25%.
- Current period is the rolling 90 days; portfolio development compares against the immediately preceding 90 days.
- A 60–89 day return is score-only and worth 0.5 reactivation units; a return of at least 90 days is worth 1 unit.
- A commission is created only when commercial ownership was transferred strictly before delivery and the prior inactivity was at least 90 days.
- Missing components do not count as zero: 4 components is consolidated, at least 2 is provisional with available weights renormalized, and fewer than 2 is insufficient data.
- Score is available to active sellers independently of commission eligibility; permissions remain own/all profile permissions.
- Official score history starts in December 2026; no fabricated historical snapshots.
- La Criolla P-0382 has a 76-day gap: positive reactivation for Francisco's score, no retroactive commission, and forward ownership transfers to Francisco.

## Review Focus

- Boundary gaps of 59, 60, 89 and 90 days must classify predictably and preserve the separate commission rule.
- Missing score components must renormalize weights rather than dilute the score with zeros.
- Duplicate reconciliation must supersede snapshots without losing audit history or double-counting events.
- Partial payments and unapplied/pending payments must affect collections only when applied and effective.
- Price/mix comparison below 70% coverage must be labelled estimated and capped to 25–75.

---

### Task 1: Score domain and qualification rules

**Files:**
- Create: `apps/web/src/lib/vendor-score-domain.ts`
- Create: `apps/web/scripts/vendor-score-domain.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `classifyReactivationGap(days): ReactivationClassification`, `calculateComponentTarget(values): number`, `calculatePortfolioDevelopment(input): ComponentResult`, `calculateCollectionScore(input): ComponentResult`, and `combineVendorScore(components): VendorScoreResult`.

- [ ] **Step 1: Write failing tests for boundary gaps, provisional renormalization, minimum evidence, price-coverage fallback and collection delay.**
- [ ] **Step 2: Run `npm run test:vendor-score` and verify the new module is missing.**
- [ ] **Step 3: Implement the pure functions with the exact weights, thresholds, caps and status labels from the spec.**
- [ ] **Step 4: Run `npm run test:vendor-score` and verify every score-domain test passes.**
- [ ] **Step 5: Commit the domain and tests.**

### Task 2: Versioned score persistence and tenant security

**Files:**
- Create: `supabase/migrations/20261209222000_vendor_score.sql`
- Create: `apps/web/scripts/vendor-score-schema.test.mjs`

**Interfaces:**
- Produces: `vendor_score_policies`, `vendor_portfolio_events`, `vendor_score_snapshots`, and `vendor_score_contributions`, with tenant RLS, uniqueness constraints and indexes.
- Consumes: component/status values produced by Task 1.

- [ ] **Step 1: Write a schema test asserting tables, constraints, RLS policies, policy seed and supersession columns.**
- [ ] **Step 2: Run the schema test and verify it fails before the migration exists.**
- [ ] **Step 3: Add the migration with tenant-safe policies, grants, indexes and the December 2026 policy seed.**
- [ ] **Step 4: Run the schema test and a disposable PostgreSQL migration test; verify duplicate active snapshots and cross-tenant access are rejected.**
- [ ] **Step 5: Commit the persistence layer.**

### Task 3: Auditable reconciliation from sales and collections

**Files:**
- Create: `apps/web/src/lib/vendor-score.ts`
- Create: `apps/web/scripts/vendor-score-reconciliation.test.mjs`
- Modify: `apps/web/src/lib/vendor-profile.ts`

**Interfaces:**
- Produces: `ensureVendorScoreSnapshot(companyId, sellerId, asOf?): Promise<void>` and database rows compatible with `VendorScoreDashboard`.
- Consumes: Task 1 score functions and Task 2 tables.

- [ ] **Step 1: Write failing tests for idempotent reconciliation, seller ownership windows, the 70% mix threshold, settled partial payments, and superseding changed snapshots.**
- [ ] **Step 2: Run the focused tests and verify they fail because reconciliation is absent.**
- [ ] **Step 3: Implement evidence queries and reconciliation, excluding pending/anulled payments and customers acquired/reactivated in the current growth window.**
- [ ] **Step 4: Extend `getVendorProfileDashboard` to return the current score, four components, drivers and 12-month history.**
- [ ] **Step 5: Run focused tests and verify deterministic, idempotent snapshots.**
- [ ] **Step 6: Commit reconciliation and read-model changes.**

### Task 4: Seller Profile score experience

**Files:**
- Create: `apps/web/src/app/sales-engine/profile/vendor-score-card.tsx`
- Create: `apps/web/scripts/vendor-score-ui.test.mjs`
- Modify: `apps/web/src/app/sales-engine/profile/page.tsx`

**Interfaces:**
- Consumes: `dashboard.score` produced by Task 3.

- [ ] **Step 1: Write a UI wiring test for the overall score, status badge, four components, evidence counts, 12-month evolution and positive/negative drivers.**
- [ ] **Step 2: Run it and verify the score card is absent.**
- [ ] **Step 3: Implement responsive score components and management comparison while preserving existing commission cards.**
- [ ] **Step 4: Run UI and profile tests and verify provisional/insufficient states are explicit and never displayed as zero.**
- [ ] **Step 5: Commit the profile experience.**

### Task 5: La Criolla auditable correction

**Files:**
- Create: `supabase/migrations/20261209223000_la_criolla_reactivation.sql`
- Create: `apps/web/scripts/la-criolla-reactivation.test.mjs`

**Interfaces:**
- Consumes: Task 2 portfolio-event schema.
- Produces: one score-only reactivation event linked to P-0382 and a forward ownership change from Augusto Finocchietti to Francisco Valdes.

- [ ] **Step 1: Write a migration test that resolves the exact LA CRIOLLA client and P-0382, asserts a 76-day gap, changes both owner identifiers/names, and creates no commission row.**
- [ ] **Step 2: Run it and verify the correction migration is absent.**
- [ ] **Step 3: Add an idempotent guarded migration that aborts if client, sale, sellers or gap do not match the audited evidence.**
- [ ] **Step 4: Run the migration test and verify CASA CRIOLLA URCA remains unchanged.**
- [ ] **Step 5: Commit the correction.**

### Task 6: Full verification and production publication

**Files:**
- Modify only if verification exposes a defect.

**Interfaces:**
- Consumes all prior tasks.

- [ ] **Step 1: Run `npm run test:vendor-score`, `npm run test:commissions`, and the full `npm test`.**
- [ ] **Step 2: Run `npm run build` and verify a production build succeeds.**
- [ ] **Step 3: Apply both migrations to the STARLIM ERP Supabase project and query La Criolla to verify owner, score event, and absence of retroactive commission.**
- [ ] **Step 4: Push the branch changes to production `main`, wait for Vercel success, and inspect `/sales-engine/profile` on desktop/mobile.**
- [ ] **Step 5: Record the published commit and production evidence in the handoff.**
