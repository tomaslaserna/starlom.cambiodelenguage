# Perfil de vendedor: fuentes y navegación

## Intención

El perfil debe explicar y permitir auditar cada número. Las ventas propias deben coincidir con la Carrera de Ventas; las recompras deben coincidir con las Misiones visibles; y cada indicador debe conducir al módulo que origina la información.

## Diagnóstico confirmado

- `Ventas del mes` se calculaba desde `vendor_commission_entries`. Eso excluye a Augusto y Lucas porque no generan comisión, aunque sí tengan ventas propias.
- `Clientes a recomprar` contaba señales brutas de seguimiento e ignoraba misiones resueltas, rechazadas o reprogramadas.
- `Clientes a cerrar` cuenta clientes distintos con presupuestos pendientes y vigentes. Por eso puede ser menor que `Presupuestos vigentes`.

## Diseño aprobado

- Calcular ventas propias mensuales desde ventas entregadas cuyo cliente tenga al vendedor en `clients.origin_seller_id`, igual que la Carrera de Ventas. El total es IVA incluido.
- Mostrar al final una tabla `Ventas propias del mes` con fecha, pedido, cliente, total y acceso al pedido.
- Calcular recompra con la misma lógica de visibilidad que `Motor de ventas > Recompra`, incluyendo resoluciones y próximas fechas.
- Renombrar el indicador ambiguo a `Clientes con presupuesto` y explicar que representa clientes distintos con presupuesto vigente.
- Hacer navegables los ocho indicadores hacia su origen:
  - Clientes cerrados, propios y asignados: base de clientes.
  - Ventas del mes y ventas sin identificar: registro de ventas.
  - Clientes a recomprar: Misiones, pestaña Recompra.
  - Clientes con presupuesto y presupuestos vigentes: Misiones, pestaña Presupuestos.
- Conservar el detalle de comisiones separado: las ventas propias se muestran aunque el vendedor no sea comisionable.

## Enfoques considerados

1. **Fuente única compartida (elegido):** reutilizar la propiedad comercial y el estado efectivo de misiones. Evita divergencias futuras.
2. **Corregir sólo los números del perfil:** más rápido, pero mantendría cálculos paralelos que volverían a desincronizarse.
3. **Crear un tablero independiente:** agrega complejidad y duplica navegación sin resolver el origen de los datos.

## Límites

- No se cambia la política de comisiones.
- No se cambia quién es vendedor propio o vendedor a cargo.
- No se agregan nuevas tablas ni migraciones.
- El detalle de ventas propias se limita al mes vigente para coincidir con la Carrera de Ventas.

