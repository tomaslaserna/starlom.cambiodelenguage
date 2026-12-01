# Indicadores de oportunidades vigentes en Presupuestos

## Intención

El resumen superior del listado de Presupuestos debe mostrar el volumen comercial que todavía puede cerrarse, en lugar de destacar presupuestos vencidos o sumar importes que ya no representan una oportunidad vigente.

## Comportamiento aprobado

- `Presupuestos filtrados` conserva el total de filas resultantes de los filtros actuales.
- `Total filtrado` se reemplaza por `Monto no vencido` y suma únicamente presupuestos cuyo campo `valid` no sea `false`.
- `Vencidos en filtro` se reemplaza por `Oportunidades vigentes` y cuenta únicamente esos presupuestos no vencidos.
- Los filtros de estado, búsqueda, permisos y asignación se aplican antes de calcular los indicadores.
- Los presupuestos vencidos continúan visibles en la tabla cuando coinciden con los filtros; solamente quedan fuera de las dos métricas comerciales.

## Enfoques considerados

1. **Calcular sobre los resultados filtrados actuales (elegido).** Mantiene coherencia entre las tarjetas y la tabla visible, sin cambiar navegación ni filtros.
2. Calcular sobre todos los presupuestos pendientes de la empresa. Mostraría una cartera global, pero dejaría de coincidir con la búsqueda o estado elegidos.
3. Ocultar directamente los vencidos. Simplificaría el listado, pero impediría consultarlos y excede el cambio solicitado.

## Verificación

Una prueba de comportamiento comprobará que el total vigente excluye importes vencidos y que el listado utiliza las nuevas etiquetas y métricas. Después se ejecutarán TypeScript, lint y build de producción.
