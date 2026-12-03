# Compras por demanda Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Recomendar compras de demanda recurrente y compromisos concretos sin reponer ventas aisladas.
**Architecture:** Un motor puro clasifica eventos de venta de 180 días y calcula cobertura, seguridad y compra. La consulta compartida conserva stock físico y tránsito; alertas y preparación de pedidos consumen el mismo resultado.
**Tech Stack:** TypeScript, Next.js, PostgreSQL, node:test y PGlite.
**Spec:** ../specs/2026-12-03-compras-por-demanda-design.md (aprobada por el usuario).

## Global Constraints
- No modificar stock ni emitir compras por este cambio.
- Seguridad inicial 20%, sin sumar los 7 días anteriores.
- Una venta aislada no genera recompra; compromisos confirmados sí pueden hacerlo.
- No extrapolar crecimiento desde compras realizadas.

## Review Focus
- Varias líneas del mismo pedido cuentan una sola vez; probar agrupación por pedido y fecha.
- Datos futuros no pueden influir en una previsión histórica; probar fecha de corte.
- Una reserva no puede sumarse dos veces a la previsión; comprobar máximo entre ambas.
- Una venta excepcional y los períodos sin stock requieren revisión visible.
- Reembolsos fiscales por cambio de razón social no son devoluciones comerciales.

## Task 1: Motor y datos
- [ ] Crear `src/lib/demand-planning.ts`, función `planDemand(input)` con eventos de venta, stock, reservas, tránsito, mínimos, plazo y fecha de corte.
- [ ] Crear `scripts/demand-planning.test.mjs`: venta única -> cero, 100 mensuales recurrentes -> objetivo 120, saldo20 -> compra100, reserva150 -> objetivo170, tránsito120 -> cero, crecimiento/caída, ciclo largo, atípicos, futuros, negativo y redondeo.
- [ ] Ejecutar pruebas rojas; implementar; ejecutar verdes.
- [ ] Adaptar `src/lib/replenishment-v2.ts` a eventos y motor; cubrir integración SQL y paridad de alertas con PGlite.

## Task 2: Pantallas y preparación
- [ ] Modificar `src/app/purchases/replenishment/page.tsx` y `replenishment-insights.tsx`: vistas de revisión/sin recompra, motivo y frecuencia; dinero en vez de suma de unidades heterogéneas.
- [ ] Conservar `getReplenishmentSuggestions` como única fuente para preparar pedidos y alertas.
- [ ] Validar tipos, lint y render de vistas nuevas.

## Task 3: Historia y publicación
- [ ] Extraer sólo lectura eventos históricos reales y saldos; contrastar casos principales y bandas elásticas.
- [ ] Simular cortes históricos de 30 días sin acceso a ventas futuras y registrar resultados y limitaciones.
- [ ] Ejecutar suite completa y build; revisión fresca de la rama; corregir hallazgos importantes.
- [ ] Publicar por integración Git/Vercel autorizada; verificar estado del commit y salud de producción.

## Rulings
- Ejecución directa autorizada por el usuario; no se agrega otra instancia de aprobación del plan.
- Plazos desconocidos y stock no positivo se muestran como revisión; no se inventan fechas ni demanda perdida.
- Una revisión no borra compras existentes ni modifica inventario.
