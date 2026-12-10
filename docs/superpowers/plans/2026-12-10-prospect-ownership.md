# Prospect Ownership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir que vendedores reclamen, filtren y transfieran prospectos sin duplicar contactos, manteniendo propiedad y auditoría entre rondas.

**Architecture:** La asignación actual vive en `crm_prospect_states`, usando todas las claves de fuente del prospecto fusionado y el `assigned_at` más reciente para resolver propietario. Una tabla append-only registra cada cambio; las operaciones de reclamo y transferencia se ejecutan dentro de la misma transacción que valida candidato, vendedor, tenant y autorización. La UI consume el propietario efectivo, filtra localmente y usa una ruta de redirección para reclamar antes de abrir WhatsApp.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL/Supabase RLS, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-10-prospect-ownership-design.md`

## Global Constraints

- Toda escritura incluye `empresa_id` y corre bajo `withCompanyContext`.
- Sólo miembros activos con acceso efectivo `crm.ver` pueden recibir prospectos.
- El primer reclamo concurrente gana; un reclamo posterior nunca pisa al propietario.
- Transferir actualiza todas las claves de fuente fusionadas sin borrar contacto, notas o exclusiones.
- Abrir WhatsApp reclama primero, pero no marca Contactado.
- Vendedores ajenos al propietario pueden ver el prospecto, pero no contactarlo ni transferirlo.
- No se cambia comisión, propiedad de clientes ni selección de fuentes de Base prospectos.

## Review Focus

- Dos vendedores reclaman simultáneamente el mismo prospecto: uno gana y el otro recibe conflicto con propietario actual.
- Un candidato fusionado contiene claves con propietarios distintos: gana `assigned_at` más reciente y la transferencia converge todas las claves.
- Un destino está inactivo o perdió `crm.ver`: el servidor lo rechaza aunque el navegador envíe su UUID.
- Un contacto histórico existe antes de la migración: el backfill asigna al contacto más reciente sin duplicar eventos.
- Un vendedor intenta contactar o transferir un prospecto ajeno: se rechaza sin modificar contacto, asignación ni auditoría.

---

### Task 1: Persistencia tenant-safe y backfill

**Files:**
- Create: `supabase/migrations/20261210223000_prospect_ownership.sql`
- Modify: `apps/web/scripts/prospect-base-schema.test.mjs`

**Interfaces:**
- Produces: columnas `assigned_seller_id`, `assigned_seller_name`, `assigned_at`, `assigned_by` en `crm_prospect_states`.
- Produces: tabla `crm_prospect_assignment_events` con tipos `claimed | assigned | transferred | backfilled`.

- [ ] **Step 1: Escribir pruebas fallidas de esquema**

Agregar aserciones para columnas, claves foráneas, RLS, política por `app.current_empresa_id`, grants sólo a `starlim_app`, índices y backfill desde el contacto más reciente.

- [ ] **Step 2: Ejecutar la prueba y verificar RED**

Run: `node --test apps/web/scripts/prospect-base-schema.test.mjs`
Expected: FAIL por migración/columnas ausentes.

- [ ] **Step 3: Crear la migración**

La migración amplía `crm_prospect_states`, crea el historial append-only, habilita RLS, revoca roles públicos, concede a `starlim_app` y ejecuta un backfill idempotente tomando el contacto más reciente por `(empresa_id, prospect_key)`.

- [ ] **Step 4: Ejecutar la prueba y verificar GREEN**

Run: `node --test apps/web/scripts/prospect-base-schema.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat(prospects): persist audited ownership"`

### Task 2: Dominio transaccional de reclamo y transferencia

**Files:**
- Modify: `apps/web/src/lib/prospect-base.ts`
- Create: `apps/web/scripts/prospect-ownership.test.mjs`
- Modify: `apps/web/scripts/prospect-base-query.test.mjs`

**Interfaces:**
- Produces: `ProspectSellerOption = { id: string; name: string }`.
- Produces: campos `assignedSellerId`, `assignedSellerName`, `assignedAt`, `canManageAssignment`, `canContact` en `SharedProspect`.
- Produces: `listAssignableProspectSellers(session: AuthSession): Promise<ProspectSellerOption[]>`.
- Produces: `claimProspect(session: AuthSession, prospectKey: string): Promise<SharedProspectAssignment>`.
- Produces: `transferProspect(session: AuthSession, prospectKey: string, sellerId: string): Promise<void>`.
- Modifica: `markProspectContacted` reclama si está libre y rechaza si pertenece a otro.

- [ ] **Step 1: Escribir pruebas fallidas de dominio**

Cubrir reclamo libre, conflicto concurrente, contacto propio, contacto ajeno, transferencia propia, corrección administrativa, destino inválido, resolución por asignación más reciente y actualización de todas las claves fusionadas.

- [ ] **Step 2: Ejecutar pruebas y verificar RED**

Run: `node --test apps/web/scripts/prospect-ownership.test.mjs apps/web/scripts/prospect-base-query.test.mjs`
Expected: FAIL por interfaces ausentes.

- [ ] **Step 3: Implementar consultas y transacciones mínimas**

Usar bloqueo transaccional por empresa/prospecto, validación de candidato fusionado, actualización condicional para claim y evento append-only. Resolver vendedores asignables consultando miembros activos y verificando `sessionAllows(... CRM_READ_PERMISSION)` con la identidad de cada miembro.

- [ ] **Step 4: Ejecutar pruebas y verificar GREEN**

Run: `node --test apps/web/scripts/prospect-ownership.test.mjs apps/web/scripts/prospect-base-query.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat(prospects): enforce ownership lifecycle"`

### Task 3: Filtros, transferencia y reclamo antes de WhatsApp

**Files:**
- Modify: `apps/web/src/app/sales-engine/page.tsx`
- Modify: `apps/web/src/app/sales-engine/daily-missions.tsx`
- Modify: `apps/web/src/app/sales-engine/prospect-base.tsx`
- Modify: `apps/web/src/app/sales-engine/actions.ts`
- Create: `apps/web/src/app/api/prospects/claim-whatsapp/route.ts`
- Modify: `apps/web/scripts/prospect-base-ui.test.mjs`

**Interfaces:**
- Consumes: `SharedProspect` y `ProspectSellerOption` de Task 2.
- Produces: `transferProspectAction(formData: FormData)`.
- Produces: `GET /api/prospects/claim-whatsapp?prospectKey=...` que reclama y redirige a `wa.me`, o vuelve al Motor con error legible.

- [ ] **Step 1: Escribir pruebas fallidas de UI y acciones**

Comprobar filtros Todos/Mis prospectos/Sin asignar/Por vendedor, etiqueta de propietario, selector permitido, bloqueo de acciones ajenas, acción de transferencia y ruta WhatsApp que reclama antes de redirigir.

- [ ] **Step 2: Ejecutar pruebas y verificar RED**

Run: `node --test apps/web/scripts/prospect-base-ui.test.mjs apps/web/scripts/prospect-ownership.test.mjs`
Expected: FAIL por controles y rutas ausentes.

- [ ] **Step 3: Implementar la interfaz mínima**

Propagar usuario actual y vendedores asignables desde la página. Filtrar en cliente sin ocultar la vista Todos. Reemplazar el enlace directo por la ruta de claim; mostrar errores devueltos en la Base de Prospectos. La transferencia revalida `/sales-engine`.

- [ ] **Step 4: Verificar funcionalidad completa**

Run: `node --test apps/web/scripts/prospect-base-domain.test.mjs apps/web/scripts/prospect-base-query.test.mjs apps/web/scripts/prospect-base-schema.test.mjs apps/web/scripts/prospect-base-ui.test.mjs apps/web/scripts/prospect-ownership.test.mjs`
Expected: PASS.

- [ ] **Step 5: Lint y build**

Run: `npx eslint src/lib/prospect-base.ts src/app/sales-engine/page.tsx src/app/sales-engine/daily-missions.tsx src/app/sales-engine/prospect-base.tsx src/app/sales-engine/actions.ts src/app/api/prospects/claim-whatsapp/route.ts`
Expected: exit 0.

Run: `npm run build`
Expected: exit 0.

- [ ] **Step 6: Commit**

`git commit -m "feat(sales-engine): assign and transfer prospects"`

### Task 4: Publicación y comprobación productiva

**Files:**
- No product files; deployment and database verification only.

**Interfaces:**
- Consumes: migration and commits from Tasks 1–3.

- [ ] **Step 1: Aplicar la migración al proyecto STARLIM ERP**

Usar la integración Supabase sobre `tkpapbinlplqfhoxesuk` y verificar columnas, RLS, backfill y conteo de asignaciones.

- [ ] **Step 2: Ejecutar verificación final**

Repetir suite focal, lint y build sobre el HEAD a publicar.

- [ ] **Step 3: Publicar**

Push fast-forward de HEAD a `origin/main` y verificar que el remoto apunte al SHA publicado.
