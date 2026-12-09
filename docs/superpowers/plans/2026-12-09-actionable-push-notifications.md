# Actionable Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enviar únicamente señales push accionables del día al vendedor responsable, con preferencias separadas para cobranzas, seguimiento comercial y calendario.

**Architecture:** `push-notification-events.ts` seguirá siendo el generador central y consultará directamente las fuentes canónicas para producir eventos idempotentes. Un resolvedor único de destinatarios vinculará nombres e IDs comerciales con perfiles activos y aplicará fallback administrativo sólo cuando no haya responsable válido. El dispatcher existente seguirá reservando cada entrega antes de enviarla.

**Tech Stack:** Next.js/TypeScript, PostgreSQL/Supabase, Web Push, Node test runner, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-09-actionable-push-notifications-design.md`

## Global Constraints

- Zona horaria funcional: `America/Argentina/Buenos_Aires`.
- Las señales comerciales se generan sólo en la ventana 09:00–09:04; calendario conserva hora exacta y recuperación de cron demorado.
- No se envían números internos de remito o presupuesto en el texto push.
- Un evento sólo puede reservarse una vez por dispositivo y `event_key`.
- Las consultas y cambios de preferencias permanecen aislados por `empresa_id` y `user_id`.

## Review Focus

- Venta con `seller_id` del usuario que la cargó pero `seller_name` de otro vendedor: debe recibirla el vendedor comercial indicado por nombre.
- Entidad sin vendedor resoluble: debe caer una sola vez en administradores activos, no desaparecer ni difundirse a todos los operadores.
- Cron ejecutado varias veces dentro de la ventana: la misma señal debe conservar `event_key` y deduplicarse.
- Fechas límite en UTC cerca de medianoche: la comparación debe usar la fecha de Buenos Aires.
- Suscripción anterior a la migración: debe conservar cobranzas/calendario y habilitar seguimiento comercial.

---

### Task 1: Eventos diarios y destinatarios

**Files:**
- Modify: `apps/web/src/lib/push-notification-events.ts`
- Modify: `apps/web/scripts/push-notification-events.test.mjs`
- Modify: `apps/web/scripts/calendar-push-events.test.mjs`

**Interfaces:**
- Produces: `PushEventCategory = "collections" | "sales" | "calendar"` and `listDuePushEvents(now?: Date): Promise<PushEvent[]>`.
- Consumes: tablas `sales`, `clients`, `quotes`, `sales_mission_completions`, `crm_leads`, `price_list_shares`, `calendar_activities`, `profiles`, `usuario_empresa`.

- [ ] **Step 1: Write failing tests** for due-today-only collections, commercial owner resolution, admin fallback, repurchase, quote expiry, lead/mission/list recontact and Buenos Aires date boundaries.
- [ ] **Step 2: Run** `npm run test:push` and confirm the new assertions fail for missing behavior.
- [ ] **Step 3: Implement** the central SQL-backed generators and concise message copy; remove the five-day overdue cycle and remittance number helper.
- [ ] **Step 4: Run** `npm run test:push` and confirm all push event tests pass.
- [ ] **Step 5: Commit** event generation and tests.

### Task 2: Commercial push preference

**Files:**
- Modify: `apps/web/src/lib/push-notifications.ts`
- Modify: `apps/web/src/lib/push-notification-dispatcher.ts`
- Modify: `apps/web/src/components/push-notification-settings.tsx`
- Modify: `apps/web/scripts/push-subscriptions.test.mjs`
- Modify: `apps/web/scripts/push-notification-dispatcher.test.mjs`

**Interfaces:**
- Produces: `PushPreferences { collections: boolean; sales: boolean; calendar: boolean }`.
- Consumes: `PushEvent.category` from Task 1.

- [ ] **Step 1: Write failing tests** that persist, list and filter `sales_enabled` and accept any one of the three preferences.
- [ ] **Step 2: Run** `npm run test:push` and confirm failure because `sales` is absent.
- [ ] **Step 3: Implement** server validation, dispatcher filtering and the third checkbox `Seguimientos`.
- [ ] **Step 4: Run** `npm run test:push` and confirm green.
- [ ] **Step 5: Commit** preference and dispatcher changes.

### Task 3: Schema migration

**Files:**
- Create: `supabase/migrations/<timestamp>_actionable_push_notifications.sql`
- Modify: `apps/web/scripts/push-notifications-migration.test.mjs`

**Interfaces:**
- Produces: `push_subscriptions.sales_enabled boolean NOT NULL DEFAULT true`; delivery category constraint accepts `sales`.
- Consumes: production tables created by the mobile push migrations.

- [ ] **Step 1: Extend the PGlite test** to assert the new column default, category constraint and at-least-one-preference check.
- [ ] **Step 2: Run** `npm run test:push` and confirm migration test failure.
- [ ] **Step 3: Generate migration** with `supabase migration new actionable_push_notifications` and implement idempotent DDL plus grants/RLS preservation.
- [ ] **Step 4: Run** `npm run test:push` and confirm green; run Supabase advisors and inspect relevant warnings.
- [ ] **Step 5: Commit** migration and tests.

### Task 4: Verification and release

**Files:**
- Modify only if verification exposes a regression.

**Interfaces:**
- Consumes: all prior tasks.
- Produces: tested production release and verified delivery query.

- [ ] **Step 1: Run** `npm test` and require zero failures.
- [ ] **Step 2: Run** `npm run build` and require exit code 0.
- [ ] **Step 3: Apply** the reviewed migration to project `tkpapbinlplqfhoxesuk` and query the new column/constraint.
- [ ] **Step 4: Push** the verified commit to `main` and inspect the production deployment.
- [ ] **Step 5: Query** production event generation/deliveries to confirm no historical overdue cycle is eligible and recipient ownership is singular.

