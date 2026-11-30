# Sales Engine Recontact Tabs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Centralizar el seguimiento por consumo en el Motor de ventas y organizar todas las misiones en Presupuestos, Recompra y Reactivación.

**Architecture:** `getCustomerFollowUp()` permanece como fuente única y `getVendorClients()` conserva el recorte por cartera. `buildCrmMissions()` asignará una pestaña explícita a cada misión; la UI filtrará el mismo arreglo sin duplicar consultas ni persistencia. La ruta anterior se convertirá en un redirect reversible.

**Tech Stack:** Next.js 16, React 19, TypeScript, Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-30-sales-engine-recontact-tabs-design.md`

## Global Constraints

- No crear tablas ni migraciones.
- No duplicar el cálculo de `getCustomerFollowUp()`.
- Mantener permisos, asignación por vendedor y persistencia de `sales_mission_completions`.
- `sin_historial` no genera misiones automáticas.
- Publicar únicamente después de pruebas, TypeScript y build de producción.

## Review Focus

- Un cliente `perdido` no debe aparecer simultáneamente en Recompra.
- Leads y listas deben permanecer visibles dentro de Presupuestos.
- Una pestaña sin misiones debe mostrar estado vacío sin afirmar que todo el Motor está al día.
- `?tab=` inválido debe caer en Presupuestos.
- El redirect anterior debe conservar un destino útil y no formar un ciclo.

---

### Task 1: Clasificación única de misiones

**Files:**
- Modify: `apps/web/src/lib/crm-missions.ts`
- Modify: `apps/web/scripts/crm-missions.test.mjs`

**Interfaces:**
- Consumes: `CrmMission.kind` y el bucket de clientes que ya recorre `buildCrmMissions()`.
- Produces: `CrmMissionLane`, `CrmMission.lane`, `normalizeCrmMissionLane(value)` y `missionsForLane(missions, lane)`.

- [ ] **Step 1: Escribir pruebas fallidas**

Agregar casos que demuestren que presupuesto/lead/lista pertenecen a `presupuestos`, `contactar` y `riesgo` a `recompra`, `perdido` a `reactivacion`, y que un valor de URL inválido normaliza a `presupuestos`.

- [ ] **Step 2: Verificar RED**

Run: `node --test scripts/crm-missions.test.mjs`
Expected: FAIL porque las misiones todavía no exponen `lane` ni los helpers.

- [ ] **Step 3: Implementar clasificación mínima**

Agregar los tipos/helpers y asignar `lane` al construir cada misión, sin cambiar score, urgencia, filtrado o reprogramación.

- [ ] **Step 4: Verificar GREEN**

Run: `node --test scripts/crm-missions.test.mjs`
Expected: PASS.

### Task 2: Tres pestañas en Misiones de hoy

**Files:**
- Modify: `apps/web/src/app/sales-engine/page.tsx`
- Modify: `apps/web/src/app/sales-engine/daily-missions.tsx`
- Modify: `apps/web/scripts/seller-mobile-shell.test.mjs`

**Interfaces:**
- Consumes: `CrmMission.lane`, `normalizeCrmMissionLane()` y `missionsForLane()` de Task 1.
- Produces: tabs Presupuestos/Recompra/Reactivación con contador, `defaultLane` derivado de `searchParams.tab`, y listado filtrado.

- [ ] **Step 1: Escribir prueba fallida de contrato de pantalla**

Actualizar la prueba del Motor para exigir las tres etiquetas, `defaultLane` y el filtrado mediante `missionsForLane()`.

- [ ] **Step 2: Verificar RED**

Run: `node --test scripts/seller-mobile-shell.test.mjs`
Expected: FAIL porque la UI actual muestra tarjetas por tipo y una lista conjunta.

- [ ] **Step 3: Implementar tabs**

Convertir `DailyMissions` en cliente interactivo, mantener el encabezado y formularios existentes, y mostrar estado vacío específico para la pestaña activa. `SalesEnginePage` normaliza `searchParams.tab` y lo entrega como `defaultLane`.

- [ ] **Step 4: Verificar GREEN**

Run: `node --test scripts/crm-missions.test.mjs scripts/seller-mobile-shell.test.mjs`
Expected: PASS.

### Task 3: Retirar la bandeja duplicada

**Files:**
- Modify: `apps/web/src/lib/navigation.ts`
- Replace: `apps/web/src/app/customers/follow-up/page.tsx`
- Modify: `apps/web/scripts/crm-vendor-wiring.test.mjs`

**Interfaces:**
- Consumes: URL canónica `/sales-engine?tab=recompra`.
- Produces: navegación sin “Seguimiento clientes” y redirect permanente de compatibilidad.

- [ ] **Step 1: Escribir prueba fallida**

Exigir que la navegación no contenga `/customers/follow-up` y que la página histórica redirija a `/sales-engine?tab=recompra`.

- [ ] **Step 2: Verificar RED**

Run: `node --test scripts/crm-vendor-wiring.test.mjs`
Expected: FAIL porque el submenú y la página operativa todavía existen.

- [ ] **Step 3: Implementar retiro reversible**

Eliminar solo el ítem de navegación y reemplazar la página histórica por `redirect("/sales-engine?tab=recompra")`; conservar archivos de dominio y acciones no referenciadas hasta una limpieza separada.

- [ ] **Step 4: Verificar GREEN y regresión**

Run: `node --test scripts/crm-missions.test.mjs scripts/seller-mobile-shell.test.mjs scripts/crm-vendor-wiring.test.mjs scripts/sales-mission-completion.test.mjs`
Expected: PASS.

- [ ] **Step 5: Verificación integral**

Run: `npx tsc --noEmit && npm run build`
Expected: exit 0.

- [ ] **Step 6: Commit y publicación**

Commit: `feat(sales-engine): centralize customer recontact missions`
Push: `git push origin HEAD:main`
Expected: despliegue Vercel Production en estado Ready.
