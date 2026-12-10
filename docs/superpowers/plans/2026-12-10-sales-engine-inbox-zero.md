# Sales Engine Inbox Zero Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convertir los indicadores del Motor de ventas en bandejas clickeables, explicables y resolubles que puedan llevarse a cero.

**Architecture:** Extender las misiones existentes con su clasificación de origen y derivar los cuatro grupos mediante funciones puras. Mover los indicadores al componente cliente que ya administra las pestañas, de modo que seleccionar un cuadro filtre la misma lista operativa sin duplicar estados ni persistencia.

**Tech Stack:** Next.js 16, React 19, TypeScript, server actions existentes, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-10-sales-engine-inbox-zero-design.md`

## Global Constraints

- Reutilizar la persistencia y las server actions actuales de misiones.
- Mantener permisos y aislamiento por empresa/vendedor.
- No agregar dependencias ni nuevas tablas.
- Conservar las cuatro pestañas actuales y la experiencia móvil.
- El cero debe verse como “Al día”, no como una alerta vacía.

## Review Focus

- Una misión que pertenece a dos indicadores debe desaparecer de ambos tras resolverse.
- `Cartera en observación` debe excluir clientes en contacto preventivo normal.
- Seleccionar una pestaña debe salir del filtro de indicador sin dejar una combinación confusa.
- Un indicador en cero debe seguir explicando su origen y verse positivo.
- Listas de más de cien misiones deben conservar acciones y navegación sin duplicar claves.

---

### Task 1: Clasificación explicable de misiones

**Files:**
- Modify: `apps/web/src/lib/crm-missions.ts`
- Test: `apps/web/scripts/crm-missions-inbox-zero.test.mjs`

**Interfaces:**
- Produces: `CrmMission.sourceBucket?: "perdido" | "riesgo" | "contactar"`; `SalesInboxKey`; `missionsForInbox(missions, key)`.

- [ ] **Step 1: Write the failing test** que fija la composición exacta de los cuatro indicadores y demuestra que cartera excluye `contactar`.
- [ ] **Step 2: Run test to verify it fails** con `node --test apps/web/scripts/crm-missions-inbox-zero.test.mjs`.
- [ ] **Step 3: Implement the classification interfaces** y asignar `sourceBucket` al construir misiones de cliente.
- [ ] **Step 4: Run test to verify it passes**.
- [ ] **Step 5: Commit** con `feat(sales-engine): classify inbox zero missions`.

### Task 2: Indicadores clickeables y bandeja integrada

**Files:**
- Modify: `apps/web/src/app/sales-engine/page.tsx`
- Modify: `apps/web/src/app/sales-engine/daily-missions.tsx`
- Test: `apps/web/scripts/sales-engine-inbox-zero-ui.test.mjs`

**Interfaces:**
- Consumes: `SalesInboxKey`, `missionsForInbox` de Task 1.
- Produces: selección cliente de indicador, lista filtrada y estado visual “Al día”.

- [ ] **Step 1: Write the failing UI wiring test** para botones, nombres de bandejas, origen visible, cero positivo y conservación del formulario `Realizada`.
- [ ] **Step 2: Run test to verify it fails**.
- [ ] **Step 3: Move summary cards into `DailyMissions`** y derivar sus conteos desde las mismas misiones.
- [ ] **Step 4: Make each summary card a button** que selecciona su bandeja y hacer que cualquier pestaña limpie esa selección.
- [ ] **Step 5: Render source explanation** y el mismo formulario operativo para cada misión filtrada.
- [ ] **Step 6: Run focused tests, ESLint and production build**.
- [ ] **Step 7: Commit** con `feat(sales-engine): add clickable inbox zero queues`.

### Task 3: Verificación y publicación

**Files:**
- Verify only.

**Interfaces:**
- Consumes: commits from Tasks 1–2.
- Produces: build publicado en `main`.

- [ ] **Step 1: Run the focused Motor de ventas tests**.
- [ ] **Step 2: Run the production build**.
- [ ] **Step 3: Request a fresh final code review** focused on overlapping queues and action regressions.
- [ ] **Step 4: Fix any Important/Critical finding and repeat focused verification**.
- [ ] **Step 5: Push HEAD to `origin/main` and verify the production route**.

