# Compras basadas en demanda de clientes

Estado: aprobada expresamente por el usuario el 03/12/2026. Implementación y publicación autorizadas.

## Objetivo

Anticipar faltantes de productos habituales sin inmovilizar caja en artículos comprados para una venta particular. Mantener la fuente compartida de stock físico, reservas y compras por ingresar.

## Evidencia de StarLim al 03/12/2026

- El cálculo actual pondera cantidades vendidas en tres ventanas de 30 días (60%, 30% y 10%). No exige repetición de pedidos y puede recomendar recompra después de una venta aislada.
- Se encontraron 306 productos vendidos en los últimos 90 días. De ellos, 121 aparecen en un solo pedido. Esto es una señal para revisar, no prueba de que todos sean ocasionales.
- DES-00342, bandas elásticas por kg: una venta de 1 kg el 02/12/2026 y ninguna otra en 180 días. Su saldo negativo debe revisarse en inventario; no justifica crear demanda futura.
- El catálogo contiene SB7, no CB7. SB7 de 5 litros registra 5 pedidos en 180 días: 19 unidades en los últimos 30 días, ninguna en los 30 anteriores y 1 en los siguientes 30. Ese salto exige revisar la frecuencia antes de extrapolar crecimiento.

## Alternativas

1. Mantener la media ponderada y agregar un porcentaje fijo: sencillo, pero conserva la recompra de ventas ocasionales.
2. Usar mínimos fijos por artículo: protege esenciales conocidos, pero requiere mantenimiento y no sigue la demanda.
3. Clasificar recurrencia y proyectar demanda: recomendada. Combina ventas repetidas, tendencia y plazos, manteniendo revisión para artículos nuevos o excepcionales.

La alternativa 3 fue aprobada por el usuario.

## Reglas propuestas

1. Separar productos habituales, demanda nueva/ocasional y productos sin demanda reciente. Como umbral inicial de habitualidad: al menos 3 pedidos entregados en 2 semanas distintas durante 90 días. Los artículos de ciclo largo se revisan con 180 días de historial y la cadencia entre compras. Un cliente que compra repetidamente también cuenta; no se exige tener varios clientes.
2. Las ventas aisladas no generan stock de seguridad ni recompra automática. Aparecen en una vista de revisión con pedidos, fechas, clientes y cantidades. Un producto nuevo no se descarta: se informa que falta historial.
3. Un pedido confirmado que no pueda cubrirse genera una necesidad concreta aunque el producto sea ocasional. Esa necesidad se identifica por separado de la previsión futura para evitar sumarla dos veces.
4. Proyectar los siguientes 30 días usando ventas reales, frecuencia y tendencia. Analizar hasta 180 días y comparar períodos completos. Las compras realizadas no son una señal de crecimiento. Un pedido excepcional grande se señala y no determina por sí solo una tendencia sostenida. Devoluciones comerciales y días sin stock se identifican para no sobreestimar ni confundir falta de existencias con falta de demanda.
5. Propuesta inicial de seguridad: 20% de demanda mensual para habituales, sin acumular además los 7 días actuales. El plazo real del proveedor puede exigir mayor protección. Los plazos desconocidos se muestran como pendientes de configurar, no como entrega inmediata garantizada.
6. Necesidad del horizonte = el mayor entre la demanda prevista y los compromisos confirmados pendientes de ese horizonte. Compra sugerida = necesidad + seguridad − físico − compras por ingresar, con mínimo cero y redondeo al bulto configurado. Así un compromiso que ya forma parte de la previsión no se suma otra vez. Si el producto es ocasional, previsión y seguridad son cero: sólo se cubre el compromiso concreto. Los saldos negativos históricos se señalan para revisión, sin convertirlos en una venta futura.
7. Los mínimos estratégicos sólo se aplican si están expresamente configurados para un artículo esencial; no se crean a partir de una venta aislada.
8. La prioridad depende del faltante previsto antes de la siguiente recepción, no solamente de que el saldo físico sea cero. Mostrar cobertura, plazo, próxima recepción y motivo de la sugerencia. No prometer una fecha de recepción si no existe.

## Qué verá el equipo

- Reponer: productos habituales con faltante previsto y necesidades de pedidos confirmados.
- Revisar demanda: ventas aisladas, nuevos productos, saltos excepcionales, plazos desconocidos y períodos afectados por falta de stock.
- Sin recompra: artículos sin demanda suficiente para mantener existencias, con acceso a su historial.

Cada sugerencia expone ventas recientes, número de pedidos, tendencia, saldo físico, reservas, compras por ingresar, cobertura y motivo. Diferenciar claramente una recomendación de un pedido ya emitido al proveedor. No sumar kg, paquetes y unidades como una cifra homogénea de necesidad; priorizar artículos y dinero estimado.

## Ejemplo

Si el consumo mensual validado es 100 y no hay crecimiento demostrado, el objetivo con 20% de reserva es 120. Con 20 disponibles y sin entradas pendientes, se compran 100. Si las ventas reales crecen a 120, la siguiente previsión se recalcula con esa evidencia. Haber comprado 120 no obliga a comprar 140 después.

## Validación antes de publicar

Comparar recomendaciones actuales y propuestas con datos reales; revisar los artículos principales y los casos excepcionales; simular meses históricos sin usar ventas futuras para predecirlos. Probar venta única, recurrencia de un solo cliente, crecimiento, caída, falta de stock, devoluciones, reserva confirmada, tránsito y redondeo por caja. Verificar que alertas y preparación de pedidos usen exactamente la misma recomendación. No crear ni enviar compras automáticamente ni alterar stock por este cambio.
