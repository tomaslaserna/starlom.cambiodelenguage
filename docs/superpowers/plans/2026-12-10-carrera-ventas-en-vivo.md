# Carrera de Ventas en Vivo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Incorporar al Motor de ventas una carrera mensual en vivo que muestre el aporte de Augusto Finocchietti, Lucas La Serna, Matias Ferrer y Francisco Valdes a una meta compartida de Starlim, con ranking, pistas y una grafica acumulada por vendedor.

**Architecture:** La base guarda una meta mensual compartida, su auditoria y el plantel participante por empresa. Un servicio server-side calcula el tablero desde ventas canonicas entregadas, usando el importe final ajustado con IVA incluido; separa ventas asignadas y sin asignar, y produce series acumuladas por dia. Una API autenticada entrega snapshots sin cache y permite que solo administradores cambien la meta. La pantalla cliente conserva el ultimo snapshot valido y refresca cada 15 segundos solo cuando la pagina esta visible.

**Tech Stack:** Next.js App Router, React, TypeScript, PostgreSQL/Supabase, SQL tenant-safe, Node test runner, SVG responsivo sin dependencia grafica adicional.

**Spec:** `docs/superpowers/specs/2026-12-10-carrera-ventas-en-vivo-design.md`

## Global Constraints

- La carrera cuenta exclusivamente ventas en estado canonico `entregado`.
- El importe es el total final cobrado al cliente, IVA incluido, ajustado por notas de credito y debito vigentes.
- La meta es de la marca/empresa y no una meta individual; inicia en ARS 30.000.000.
- El total de participantes mas `Sin asignar` debe reconciliar exactamente con el total Starlim.
- Augusto y Lucas participan del ranking aunque no generen comisiones.
- Solo administradores pueden editar la meta; todos los usuarios con acceso al Motor de ventas pueden leer el tablero.
- El mes se interpreta en `America/Buenos_Aires` y hereda automaticamente la ultima meta previa si aun no existe una propia.
- No modificar la pagina historica de administracion de vendedores ni usar el ledger de comisiones como fuente.
- No incorporar `.superpowers/` ni artefactos PDF no relacionados al commit.

## Review Focus

- Evitar doble conteo por joins con notas fiscales, eventos o documentos reemplazados.
- Verificar tenant isolation en tablas, consultas y rutas.
- Verificar que cambios de asignacion de vendedor alteren el aporte correcto sin cambiar el total Starlim.
- Verificar que el refresco se pause con la pestaña oculta y preserve el ultimo snapshot ante errores.
- Verificar accesibilidad, modo proyeccion y legibilidad movil/escritorio.

---

## Task 1: Persistencia tenant-safe de meta, participantes y auditoria

**Files:**
- Create: `supabase/migrations/20261210193000_live_sales_race.sql`
- Create: `apps/web/scripts/sales-race-schema.test.mjs`

- [ ] Escribir primero pruebas estructurales que exijan tablas `sales_team_goals`, `sales_team_goal_events` y `sales_race_participants`, claves unicas por empresa/periodo o empresa/perfil, importes no negativos, indices, RLS y politicas basadas en `app.current_empresa_id`.
- [ ] Exigir en la prueba un seed idempotente para diciembre 2026 por ARS 30.000.000 y para los cuatro perfiles canonicos, resueltos por identidad normalizada dentro de la empresa.
- [ ] Ejecutar `node --test scripts/sales-race-schema.test.mjs` desde `apps/web` y comprobar el fallo esperado.
- [ ] Crear la migracion con UUIDs, timestamps, FK a empresa/perfiles, auditoria de cambios y grants para `starlim_app`.
- [ ] Implementar el seed sin depender de IDs fijos y sin duplicar filas si ya existe configuracion.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): add tenant-safe goals and participants`

## Task 2: Dominio puro y reconciliacion del snapshot

**Files:**
- Create: `apps/web/src/lib/sales-race-domain.ts`
- Create: `apps/web/scripts/sales-race-domain.test.mjs`

- [ ] Escribir pruebas para participantes en cero, ranking descendente, desempate por cantidad y nombre, porcentaje de avance, total asignado, `Sin asignar`, reconciliacion exacta y series diarias acumuladas.
- [ ] Cubrir el cambio de vendedor de una venta: cambia la linea individual, pero no cambia el total Starlim.
- [ ] Cubrir dias sin ventas, montos negativos por ajustes y una meta cero sin divisiones invalidas.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Implementar tipos `SalesRaceSnapshot`, `SalesRaceParticipant`, `SalesRacePoint` y un constructor puro que use centavos o numeros normalizados para evitar deriva decimal.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): add ranking and cumulative series domain`

## Task 3: Consulta canonica y herencia mensual de meta

**Files:**
- Create: `apps/web/src/lib/sales-race.ts`
- Create: `apps/web/scripts/sales-race-query.test.mjs`
- Modify: `apps/web/src/lib/route-auth.ts`

- [ ] Escribir pruebas de contrato SQL para exigir `canonicalSalesSourceSql`, `normalizedOrderStatusSql`, estado entregado, rango mensual local y `adjustedSalesAmountSql("s.total_amount", "s")`; prohibir `netSalesAmountSql`.
- [ ] Exigir agrupacion por vendedor y fecha de negocio sin multiplicar ventas por joins, y clasificacion como `Sin asignar` cuando `seller_id` sea nulo o no pertenezca al plantel.
- [ ] Exigir que la meta del mes se cree idempotentemente desde la ultima meta anterior y registre evento de rollover del sistema.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Implementar `getSalesRaceSnapshot(companyId, period)` con contexto de empresa, una consulta agregada diaria y composicion mediante el dominio puro.
- [ ] Implementar `updateSalesRaceGoal(companyId, actorProfileId, amount)` en transaccion, con bloqueo/idempotencia, valor anterior/nuevo y auditoria.
- [ ] Exportar una constante de permiso de lectura del Motor de ventas si mejora la consistencia, manteniendo CRM como puerta de lectura.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): calculate delivered vat-inclusive progress`

## Task 4: API autenticada para lectura y edicion de meta

**Files:**
- Create: `apps/web/src/app/api/sales-engine/race/route.ts`
- Create: `apps/web/scripts/sales-race-route.test.mjs`

- [ ] Escribir pruebas que exijan GET con `CRM_READ_PERMISSION`, respuesta `Cache-Control: no-store`, validacion de periodo y errores JSON estables.
- [ ] Escribir pruebas que exijan PATCH same-origin, sesion staff y rol normalizado `administrador`; un jefe o vendedor debe recibir 403 aunque pueda leer la carrera.
- [ ] Exigir validacion de meta numerica, finita, no negativa y razonable antes de escribir.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Implementar GET/PATCH usando `requireApiSession`, `normalizeRole`, `ApiError` y los servicios de Task 3.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): expose secure live race api`

## Task 5: Navegacion y pagina server-side

**Files:**
- Modify: `apps/web/src/lib/navigation.ts`
- Create: `apps/web/src/app/sales-engine/vendors/page.tsx`
- Create: `apps/web/scripts/sales-race-navigation.test.mjs`

- [ ] Escribir prueba que exija el orden `Misiones`, `Vendedores`, `Perfil de vendedor` y el href `/sales-engine/vendors` bajo Motor de ventas.
- [ ] Exigir que la pagina cargue un snapshot inicial server-side, aplique permiso CRM y solo informe `canEditGoal` para administrador.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Agregar submenu y pagina con metadata, encabezado y carga inicial sin duplicar la pagina historica de RR.HH.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): add vendors submenu and race page`

## Task 6: Pantalla viva, pistas, ranking y grafica por vendedor

**Files:**
- Create: `apps/web/src/app/sales-engine/vendors/sales-race-live.tsx`
- Create: `apps/web/src/app/sales-engine/vendors/sales-race-chart.tsx`
- Create: `apps/web/src/app/sales-engine/vendors/sales-race-live.module.css`
- Create: `apps/web/scripts/sales-race-ui.test.mjs`

- [ ] Escribir pruebas de wiring para hero de meta compartida, pistas de cuatro vendedores, ranking, bloque `Sin asignar`, conciliacion y grafica con una serie/leyenda por vendedor.
- [ ] Exigir formulario de meta solo para `canEditGoal`, modo pantalla completa y estados `actualizando`, `demorado` y error conservando datos previos.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Implementar UI responsiva con importe ARS, porcentaje, ventas, ultima venta, posiciones y colores consistentes entre pista, ranking y grafica.
- [ ] Implementar grafica SVG acumulada con ejes simples, escalado dinamico, puntos finales, `aria-label`, leyenda y respeto por `prefers-reduced-motion`.
- [ ] Implementar Fullscreen API con degradacion segura y CSS de proyeccion.
- [ ] Implementar edicion optimista solo para meta, con rollback y mensaje claro si PATCH falla.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `feat(sales-race): build projected live race dashboard`

## Task 7: Refresco eficiente y tolerancia a fallos

**Files:**
- Modify: `apps/web/src/app/sales-engine/vendors/sales-race-live.tsx`
- Create: `apps/web/scripts/sales-race-polling.test.mjs`

- [ ] Escribir prueba que exija `useVisibilityAwarePolling` a 15 segundos, pausa en pestaña oculta y refresco inmediato al volver visible.
- [ ] Exigir que un error de red no vacie la pantalla, marque el snapshot como demorado y permita reintento manual.
- [ ] Ejecutar la prueba y comprobar el fallo esperado.
- [ ] Conectar polling a `/api/sales-engine/race`, abortar respuestas obsoletas y reemplazar estado solo con payload valido.
- [ ] Reejecutar la prueba hasta verde.
- [ ] Commit: `fix(sales-race): make live refresh visibility aware`

## Task 8: Integracion, regresion y publicacion

**Files:**
- Modify: `apps/web/package.json`
- Modify: `docs/superpowers/plans/2026-12-10-carrera-ventas-en-vivo.md`

- [ ] Agregar `test:sales-race` con todas las pruebas nuevas y sumarlo al comando `test` general.
- [ ] Ejecutar `npm run test:sales-race`.
- [ ] Ejecutar pruebas relacionadas: `npm run test:vendor-score`, `npm run test:commissions`, pruebas de navegacion/polling y luego `npm test` si el tiempo de suite lo permite.
- [ ] Ejecutar `npm run lint` y `npm run build`; documentar cualquier fallo preexistente sin ocultarlo.
- [ ] Probar visualmente en escritorio, movil y fullscreen con datos reales: meta, cuatro lineas, ranking, `Sin asignar`, conciliacion y actualizacion de meta.
- [ ] Revisar `git diff --check`, `git status --short` y excluir artefactos no relacionados.
- [ ] Realizar self-review contra el spec, especialmente IVA incluido, entregado, aislamiento por empresa y permisos de meta.
- [ ] Commit final si quedan ajustes: `test(sales-race): verify live race end to end`.
- [ ] Publicar a `main`, verificar el deployment de Vercel y hacer smoke test de `/sales-engine/vendors` y su API.

