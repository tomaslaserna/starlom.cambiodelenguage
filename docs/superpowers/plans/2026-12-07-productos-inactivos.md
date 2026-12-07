# Productos inactivos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir inactivar y reactivar productos sin perder historial, ocultarlos del catálogo comercial y reactivarlos automáticamente ante una entrada positiva de stock.

**Architecture:** `products.active` sigue siendo la fuente única del estado. Las operaciones manuales viven en `catalog-management`, la UI se concentra en Precios y un trigger transaccional cubre todas las rutas de entrada de stock sin duplicar lógica en cada flujo.

**Tech Stack:** Next.js 16, React 19, TypeScript, PostgreSQL/Supabase, Node test runner, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-07-productos-inactivos-design.md`

## Global Constraints

- Inactivar nunca elimina stock, costo, precios ni historial.
- Los inactivos no aparecen en canales comerciales.
- Los inactivos sí pueden seleccionarse en ingresos de stock.
- Sólo movimientos `entrada_compra` o `ajuste_positivo` reactivan.
- Toda transición se audita y respeta `empresa_id`.

## Review Focus

- Un movimiento positivo duplicado no debe crear auditorías repetidas.
- Una salida o ajuste negativo nunca debe reactivar.
- Usuarios sin `productos.editar` no deben ver ni ejecutar acciones de estado.
- Las búsquedas de stock deben identificar claramente productos inactivos.
- Inactivar un producto ya inactivo y reactivar uno activo deben ser idempotentes.

---

### Task 1: Dominio de estado de producto

**Files:**
- Modify: `apps/web/src/lib/catalog-management.ts`
- Modify: `apps/web/src/app/prices/actions.ts`
- Test: `apps/web/scripts/product-activation-domain.test.mjs`

**Interfaces:**
- Produces: `listInactiveProducts(companyId, query, page, pageSize)`, `setProductActive(session, productId, active, reason)` y acciones de servidor manuales.

- [ ] Escribir pruebas fallidas para listado, transición idempotente, aislamiento por empresa y auditoría.
- [ ] Ejecutar `node --test scripts/product-activation-domain.test.mjs` y confirmar el fallo esperado.
- [ ] Implementar las funciones y acciones con permiso `productos.editar`.
- [ ] Ejecutar la prueba hasta obtener PASS.
- [ ] Commit de la tarea.

### Task 2: Gestión visual de inactivos

**Files:**
- Modify: `apps/web/src/app/prices/page.tsx`
- Modify: `apps/web/src/app/prices/[id]/edit/page.tsx`
- Create: `apps/web/src/app/prices/inactive/page.tsx`
- Test: `apps/web/scripts/product-activation-ui.test.mjs`

**Interfaces:**
- Consumes: funciones y acciones de Task 1.
- Produces: botón `Inactivos`, listado con búsqueda/reactivación y acción de inactivar en ficha.

- [ ] Escribir pruebas fallidas de comportamiento y permisos de las pantallas.
- [ ] Ejecutar `node --test scripts/product-activation-ui.test.mjs` y confirmar el fallo esperado.
- [ ] Implementar las pantallas y confirmaciones.
- [ ] Ejecutar la prueba hasta obtener PASS.
- [ ] Commit de la tarea.

### Task 3: Entrada de stock y reactivación automática

**Files:**
- Modify: `apps/web/src/lib/inventory.ts`
- Modify: `apps/web/src/app/api/stock/products/route.ts`
- Create: `supabase/migrations/<timestamp>_reactivate_products_on_stock_intake.sql`
- Test: `apps/web/scripts/product-stock-reactivation.test.mjs`

**Interfaces:**
- Produces: búsqueda de inactivos para ingresos y trigger idempotente de reactivación/auditoría.

- [ ] Escribir prueba PGlite fallida para entradas positivas, salidas, idempotencia y aislamiento por empresa.
- [ ] Ejecutar `node --test scripts/product-stock-reactivation.test.mjs` y confirmar el fallo esperado.
- [ ] Crear la migración con Supabase CLI y modificar el selector de ingreso para incluir/etiquetar inactivos.
- [ ] Ejecutar la prueba hasta obtener PASS.
- [ ] Commit de la tarea.

### Task 4: Desactivar los 28 productos aprobados

**Files:**
- Create: `supabase/reconciliations/inactivate-unused-products-2026-12-07.sql`
- Test: consulta de verificación en la base vinculada.

**Interfaces:**
- Consumes: lista aprobada de 28 SKU.
- Produces: productos inactivos y auditoría trazable, sin borrado físico.

- [ ] Crear reconciliación idempotente limitada a los 28 SKU y a `empresa_id = 1`.
- [ ] Verificar primero que los 28 continúan sin historial y con stock cero.
- [ ] Ejecutar la reconciliación en la base vinculada.
- [ ] Verificar 28 inactivos, cero faltantes y cero productos adicionales afectados.
- [ ] Commit de la tarea.

### Task 5: Verificación integral

**Files:**
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: Tasks 1-4.

- [ ] Agregar `test:product-activation` con las tres pruebas nuevas.
- [ ] Ejecutar el conjunto específico y confirmar PASS.
- [ ] Ejecutar lint, TypeScript/build y suite completa; registrar cualquier fallo preexistente por nombre.
- [ ] Revisar el diff contra el diseño y realizar revisión final.
- [ ] Commit final.
