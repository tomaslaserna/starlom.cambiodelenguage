# Price List Category Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exportar listas de precios completas o filtradas por uno o varios rubros activos.

**Architecture:** Reutilizar la categoría real de `products` como fuente única. La página carga las categorías activas, el formulario envía selecciones repetibles, la ruta las conserva en la redirección y el generador PDF normaliza y aplica el filtro exacto.

**Tech Stack:** Next.js, React, TypeScript, PostgreSQL, PDFKit abstraction, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-04-price-list-category-export-design.md`

## Global Constraints

- Catálogo completo por defecto.
- Rubros dinámicos desde productos activos de la empresa.
- Uno o varios rubros combinables.
- Sin cambios de precios, márgenes, IVA o clasificación.
- No generar un PDF vacío para una selección explícita.

## Review Focus

- Categorías con tildes, espacios o caracteres especiales deben viajar sin pérdida.
- Valores duplicados o manipulados deben normalizarse y deduplicarse.
- Una categoría de otra empresa no debe filtrar ni revelar datos.
- La selección completa debe conservar exactamente el comportamiento previo.
- Una selección válida sin productos con precio debe producir un error comprensible.

---

### Task 1: Dominio y transporte de rubros

**Files:**
- Modify: `apps/web/src/lib/price-list-export.ts`
- Modify: `apps/web/src/app/api/pricing/price-list-exports/route.ts`
- Test: `apps/web/scripts/price-list-export.test.mjs`

**Interfaces:**
- Produces: `normalizeCategories(values: readonly string[]): string[]` y parámetros `category` repetibles.

- [ ] Escribir pruebas fallidas para normalización, duplicados, catálogo completo y transporte de múltiples rubros.
- [ ] Ejecutar `node --test scripts/price-list-export.test.mjs` y verificar el fallo esperado.
- [ ] Implementar la normalización y el transporte mínimo.
- [ ] Repetir la prueba hasta obtener PASS.

### Task 2: Selector dinámico en la interfaz

**Files:**
- Modify: `apps/web/src/lib/catalog.ts`
- Modify: `apps/web/src/app/prices/page.tsx`
- Modify: `apps/web/src/app/prices/price-list-export-form.tsx`
- Test: `apps/web/scripts/price-list-export.test.mjs`

**Interfaces:**
- Produces: `listActiveProductCategories(companyId: number): Promise<string[]>` y propiedad `categories: string[]` del formulario.

- [ ] Agregar pruebas fallidas para consulta acotada por empresa y controles de rubro.
- [ ] Ejecutar la prueba y comprobar RED.
- [ ] Implementar consulta dinámica y selector accesible con catálogo completo por defecto.
- [ ] Ejecutar la prueba y comprobar GREEN.

### Task 3: Filtrado y documento PDF

**Files:**
- Modify: `apps/web/src/lib/pdf/documents.ts`
- Modify: `apps/web/src/app/api/pdfs/pricing/price-list/route.ts`
- Test: `apps/web/scripts/price-list-export.test.mjs`

**Interfaces:**
- Consumes: categorías normalizadas.
- Produces: `PriceListPdfOptions.categories?: string[]` con filtro exacto y nombre de archivo descriptivo.

- [ ] Agregar pruebas fallidas para filtro exacto, encabezado, nombre y selección vacía.
- [ ] Ejecutar la prueba y comprobar RED.
- [ ] Implementar el filtro validado contra categorías de la empresa y el error de resultado vacío.
- [ ] Ejecutar la prueba y comprobar GREEN.

### Task 4: Verificación y publicación

**Files:**
- Modify only if verification exposes a defect.

- [ ] Ejecutar la prueba focalizada.
- [ ] Ejecutar `npm test`.
- [ ] Ejecutar lint y build de producción.
- [ ] Revisar el diff y preservar archivos ajenos sin seguimiento.
- [ ] Commit, push a `main`, esperar Vercel y CI, y verificar `/api/health`.

