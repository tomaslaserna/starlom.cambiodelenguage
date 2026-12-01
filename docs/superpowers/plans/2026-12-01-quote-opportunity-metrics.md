# Quote Opportunity Metrics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar los indicadores de vencidos y total general del listado de Presupuestos por cantidad e importe de oportunidades no vencidas dentro del filtro actual.

**Architecture:** Extraer el cálculo a una función pura pequeña para probar importes y conteos con datos reales, y consumirla desde la página existente después de aplicar permisos, estado y búsqueda. La tabla y sus filtros no cambian.

**Tech Stack:** Next.js 16, TypeScript, React Server Components, Node Test Runner.

**Spec:** `docs/superpowers/specs/2026-12-01-quote-opportunity-metrics-design.md`

## Global Constraints

- Las métricas se calculan únicamente sobre los presupuestos ya filtrados y accesibles.
- Un presupuesto vigente es aquel cuyo campo `valid` no es `false`.
- Los vencidos permanecen visibles en la tabla cuando coinciden con el filtro.
- No se modifican estados, permisos, navegación ni persistencia.

## Review Focus

- Lista con presupuestos vigentes y vencidos: contar y sumar solo los vigentes.
- Lista sin presupuestos vigentes: devolver cantidad `0` e importe `0`.
- Presupuesto vigente con importe decimal: conservar la suma numérica sin redondeo adicional.
- Filtro vacío: las tres tarjetas deben mostrar valores coherentes en cero.
- Estados aceptado o rechazado: las métricas siguen respetando el conjunto filtrado, sin consultar registros externos a la tabla.

---

### Task 1: Métricas comerciales vigentes

**Files:**
- Create: `apps/web/src/lib/quote-opportunity-metrics.ts`
- Create: `apps/web/scripts/quote-opportunity-metrics.test.mjs`
- Modify: `apps/web/src/app/quotes/page.tsx`

**Interfaces:**
- Consumes: arreglo de objetos con `valid: boolean` y `total: number` ya filtrados por la página.
- Produces: `quoteOpportunityMetrics(quotes): { activeCount: number; activeTotal: number }`.

- [ ] **Step 1: Escribir la prueba fallida de cálculo**

Crear casos que mezclen un presupuesto vigente de `100`, otro vigente de `50.25` y uno vencido de `900`, esperando `{ activeCount: 2, activeTotal: 150.25 }`; agregar el caso sin vigentes esperando ambos valores en cero.

- [ ] **Step 2: Ejecutar la prueba y comprobar RED**

Run: `node --test scripts/quote-opportunity-metrics.test.mjs`

Expected: FAIL porque `quote-opportunity-metrics.ts` todavía no existe.

- [ ] **Step 3: Implementar la función pura mínima**

Crear `quoteOpportunityMetrics<T extends { valid: boolean; total: number }>(quotes: T[])` y excluir solamente elementos con `valid === false`.

- [ ] **Step 4: Conectar las tarjetas del listado**

En `apps/web/src/app/quotes/page.tsx`, calcular la función sobre `quotes`, mostrar `Monto no vencido` con `activeTotal` y `Oportunidades vigentes` con `activeCount`. Mantener `Presupuestos filtrados` y la tabla sin cambios.

- [ ] **Step 5: Verificar GREEN y regresiones**

Run: `node --test scripts/quote-opportunity-metrics.test.mjs scripts/quotes-navigation-wiring.test.mjs scripts/quotes-edit-wiring.test.mjs scripts/quotes-assign-wiring.test.mjs`

Expected: todos PASS.

Run: `npx tsc --noEmit`

Expected: exit code `0`.

Run: `npx eslint src/app/quotes/page.tsx src/lib/quote-opportunity-metrics.ts`

Expected: exit code `0`.

Run: `npm run build`

Expected: compilación de producción exitosa.

- [ ] **Step 6: Commit**

```bash
git add docs/superpowers/specs/2026-12-01-quote-opportunity-metrics-design.md docs/superpowers/plans/2026-12-01-quote-opportunity-metrics.md apps/web/scripts/quote-opportunity-metrics.test.mjs apps/web/src/lib/quote-opportunity-metrics.ts apps/web/src/app/quotes/page.tsx
git commit -m "feat(quotes): show active opportunity metrics"
```
