# Validación de compras por demanda

Fuente: consultas de sólo lectura al ERP StarLim, empresa 1, realizadas el 03/12/2026. No se modificó stock ni se emitieron compras como parte de este cambio.

## Recomendación actual

| Medida | Cálculo anterior | Nueva lógica |
|---|---:|---:|
| Artículos sugeridos | 183 | 75 |
| Importe neto estimado con costos actuales | $8.441.136,48 | $4.401.974,73 |
| Bandas elásticas DES-00342 | 3 kg | 0 kg |

La reducción es una diferencia entre recomendaciones, no ahorro realizado. El análisis encontró 137 productos habituales o de ciclo largo y 163 con demanda ocasional o evidencia insuficiente entre 411 productos con historial de 180 días, mínimos o compromisos. Se consultó el catálogo activo completo; los demás artículos no tenían estas señales y no generaron compra automática. Ningún ocasional sin mínimo estratégico ni compromiso confirmado generó sugerencia.

Ejemplos: bolsa compactadora DES-01026 tiene 24 pedidos en 90 días y continúa como habitual. SB7 de 5 litros LIM-00304 queda como habitual con advertencia por pedidos excepcionalmente grandes y plazo desconocido. Con 10 unidades físicas no requiere compra según el cálculo actual; debe revisarse su crecimiento en Revisar demanda. La bandeja DES-00662 conserva las 320 unidades regularizadas y no genera compra por sus dos pedidos recientes.

## Comparación retrospectiva

Se simularon cortes al 01/09, 01/10 y 01/11 de 2026 y se comparó la previsión con los siguientes 30 días. La previsión no accede a fechas de venta posteriores al corte. Las NC operativas se descuentan sólo si su fecha es anterior al corte. Cuando existe un evento de entrega se excluyen entregas posteriores al corte; los datos importados sin ese evento usan fecha de venta como aproximación. Por eso no es una reconstrucción perfecta de todo lo que se conocía históricamente.

El comparador anterior aplica ponderaciones 60/30/10 sobre el mismo historial neto y las mismas ventanas; sirve para comparar reglas, no reproduce todas las diferencias de datos de una pantalla antigua.

| Corte | Productos evaluados | Error relativo medio anterior (SMAPE) | Nuevo | Productos previstos que luego no vendieron: anterior / nuevo | Productos que vendieron con previsión cero: anterior / nuevo |
|---|---:|---:|---:|---:|---:|
| 01/09/2026 | 440 | 123,6% | 75,7% | 142 / 13 | 79 / 131 |
| 01/10/2026 | 455 | 103,3% | 60,2% | 148 / 25 | 50 / 90 |
| 01/11/2026 | 476 | 113,9% | 64,5% | 174 / 35 | 45 / 89 |

SMAPE promedia por producto `2 × |previsión − venta| / (previsión + venta)`; cuando ambas son cero aporta cero. Evita sumar kilos, unidades y paquetes como si fueran una medida física homogénea.

La regla reduce fuertemente compras de productos que no vuelven a venderse, pero aumenta los artículos con venta futura sin previsión automática. Es el costo de no mantener stock de ventas aisladas: requiere revisar novedades, solicitudes de clientes y productos de crecimiento reciente. Los compromisos confirmados siguen generando necesidad aunque el artículo sea ocasional. No se prometen cero faltantes ni compras totalmente autónomas.

No se simularon pedidos, recepciones ni costos históricos. Los importes y cantidades sugeridas calculados con saldos actuales en cortes pasados no se usan como medidas de ahorro ni de cobertura histórica. Los días sin saldo positivo describen el registro contable, no demanda perdida medida. Las fechas de recepción no están disponibles: se advierte cuando hay tránsito sin cobertura física y se evita duplicar la compra.

## Controles de implementación

- Motor puro: venta única, repetición de un solo cliente, crecimiento, caída, límites de pedidos atípicos, fechas futuras, ciclo largo, mínimos explícitos, saldo negativo, redondeo y tránsito.
- Integración PostgreSQL/PGlite: paridad de alertas y sugerencias, aislamiento por empresa, devoluciones contra venta y contra remito, NC fiscal sin devolución física, entrega posterior al corte.
- Alertas de recepción independientes de generar compra: protege habituales, compromisos y mínimos estratégicos sin duplicar pedidos en tránsito.
- La preparación de pedidos usa las mismas recomendaciones que el panel. Las recomendaciones no son órdenes emitidas.
- Suite completa tras integrar los cambios concurrentes: 477 pruebas aprobadas, además de los grupos de calendario y notificaciones que ejecuta el comando de pruebas. Compilación de producción y lint de los archivos modificados aprobados. Vistas renderizadas con datos reales y revisión visual de revisión y recompra.
- Revisión independiente: se corrigieron devoluciones contra remito, alertas de tránsito con cobertura insuficiente y esenciales sin historial dependientes de una recepción incierta.
