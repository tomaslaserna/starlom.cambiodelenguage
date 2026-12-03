# Plan: Inicio operativo con calendario mensual

Spec: `docs/superpowers/specs/2026-12-03-home-calendar-dashboard-design.md`

## Task 1: Dashboard mensual

1. Crear pruebas de estructura y comportamiento del calendario de Inicio; observar RED.
2. Implementar `HomeMonthCalendar` y alimentar Inicio con actividades del rango visible.
3. Reemplazar métricas, quitar accesos rápidos y dejar el detalle operativo debajo.
4. Ejecutar las pruebas de calendario y estáticas; commit.

## Task 2: Vencidas a Historial

1. Crear pruebas de consulta y migración; observar RED.
2. Crear la migración con Supabase CLI.
3. Implementar la función interna, auditoría, ejecución inicial y cron diario.
4. Filtrar consultas activas como defensa adicional.
5. Ejecutar pruebas de calendario; commit.

## Task 3: Retiro de Pizarrón

1. Crear prueba de ausencia del código activo; observar RED.
2. Eliminar componentes, rutas y librerías activas, y retirar referencias de supervisor y pruebas antiguas.
3. Conservar migraciones y tablas históricas.
4. Ejecutar suite completa, lint y build; commit.

## Verificación y publicación

- Revisar la rama completa.
- Publicar en `main`.
- Aplicar/verificar la migración en Supabase.
- Esperar Vercel, verificar salud y comprobar visualmente escritorio y móvil.

