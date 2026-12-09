# Perfil de vendedor y comisiones híbridas

## Intención

Dar a cada vendedor un único lugar dentro de **Motor de ventas** para entender su cartera, sus oportunidades, sus ventas del mes y sus comisiones. La comisión debe motivar el cierre sin prometer como cobrable dinero que todavía no ingresó: una venta entregada genera comisión potencial y los cobros aplicados a esa venta liberan la parte proporcional.

## Alcance

- Agregar el submenú **Perfil de vendedor** dentro de Motor de ventas.
- Mostrar el perfil propio a vendedores y operadores comerciales; administradores y jefe comercial pueden seleccionar otro vendedor.
- Unificar identidades históricas y futuras de vendedor por UUID, conservando un nombre visible canónico.
- Reemplazar la estimación textual actual por un registro de comisión trazable por venta.
- Mantener separados sueldo, comisión y pago de comisión. Esta fase calcula y expone; no paga automáticamente desde Tesorería.

## Enfoques considerados

1. **Comisión al cobrar.** Seguro financieramente, pero el vendedor no ve el valor generado al cerrar.
2. **Comisión al entregar.** Inmediato, pero presenta como disponible dinero que todavía no ingresó y exige recuperos posteriores.
3. **Esquema híbrido — elegido.** Al entregar se genera la comisión total; los cobros aplicados habilitan la parte disponible de forma proporcional. Es el único enfoque que satisface simultáneamente motivación comercial y control de caja.

## Identidad canónica del vendedor

La relación nueva usa `seller_id`/UUID. `seller_name` queda como instantánea legible, nunca como clave de cálculo.

Mapeo inicial aprobado:

| Alias histórico | Identidad visible |
| --- | --- |
| LUCAS | Lucas La Serna |
| AUGUSTO | Augusto Finocchietti |
| MATIAS | Matias Ferrer |
| FRAN, FRANCISCO | Francisco Valdes |

La migración actualiza alias en ventas, clientes, metas y configuración histórica; además completa `sales.seller_id` cuando la identidad es inequívoca. Los registros ambiguos se informan y no se asignan silenciosamente.

## Reglas comerciales

### Base

- La venta genera comisión cuando pasa a **entregado**.
- La base es el importe comercial neto sin IVA, después de descuentos.
- Notas de crédito y devoluciones reducen la base; notas de débito la aumentan.
- Una venta cancelada no genera comisión.
- Una venta cuyo importe neto vigente queda en cero por una devolución total no consume el lugar de primera o segunda compra; la secuencia posterior se recalcula de forma determinista.
- La regla y el porcentaje se congelan en la venta: cambios futuros no reescriben períodos anteriores.
- Si dos ventas se entregan en el mismo instante, se ordenan por evento exacto de entrega, número comercial y UUID como último desempate.

### Cliente nuevo

Cliente sin ventas entregadas anteriores en la empresa:

- primera compra: 10%;
- segunda compra: 50%;
- tercera y siguientes: 10%.

### Cliente recuperado

Cliente con compras anteriores que vuelve después de más de 90 días completos sin una venta entregada:

- primera compra del ciclo recuperado: 10%;
- segunda compra consecutiva del ciclo: 30%;
- tercera y siguientes: 10%.

Una nueva interrupción superior a 90 días inicia un nuevo ciclo recuperado. El historial anterior se usa para clasificar, pero no se mezcla con la numeración del nuevo ciclo.

### Cliente existente sin recuperación

Las compras que no sean primera/segunda de un ciclo nuevo o recuperado usan 10%.

## Comisión total y disponible

Cada venta entregada crea una entrada de comisión con:

- vendedor e identidad congelados;
- cliente;
- tipo de ciclo (`nuevo`, `recuperado`, `continuidad`);
- número de compra dentro del ciclo;
- base neta;
- porcentaje aplicado;
- comisión total generada;
- importe neto cobrado aplicado a esa venta;
- comisión disponible;
- ajustes y saldo pendiente.

La disponibilidad es proporcional:

`comisión disponible = comisión total vigente × min(bruto cobrado válido aplicado / bruto vigente de la venta, 1)`

La proporción usa importes finales con IVA porque así se registran las imputaciones de cobro; esa proporción se aplica sobre la comisión calculada siempre sobre neto sin IVA. Esto evita mezclar bases y conserva una liberación exacta.

Ejemplo: una comisión total de $100.000 con 30% de la venta cobrada se presenta como **$30.000 / $100.000**.

Los cobros se toman exclusivamente de imputaciones aprobadas a un remito/venta. Se computa el neto entre créditos y reversiones del mismo pago, por lo que anular un cobro revierte también la disponibilidad. Cuando un saldo a favor se aplica después, la nueva imputación conserva trazabilidad hacia el pago que originó el crédito. El saldo a favor sin imputar no libera comisión. Un pago parcial libera una parte; al completar el cobro libera el resto.

Los E-cheques no liberan comisión al ser recibidos: liberan recién cuando Tesorería los marca como **acreditados** (`admin_echeqs.status = 'cleared'`). Si luego se anulan, dejan de ser cobrables.

Si una nota de crédito aparece después de un cobro, se recalcula el total vigente y su disponibilidad. Nunca puede quedar disponible más que la comisión total vigente. Toda diferencia queda auditada; no se borra el historial.

## Persistencia y trazabilidad

Se agrega una política versionada por empresa y un libro de comisión por venta.

### Política

Guarda fecha de vigencia, días de recuperación y los seis porcentajes aprobados. Solo puede haber una política vigente para una fecha. Modificarla crea una nueva versión.

### Entrada por venta

Una fila única por venta guarda la clasificación y valores congelados. Se actualizan únicamente los importes derivados de cobros y ajustes, con auditoría e idempotencia. La entrada enlaza `sale_id`, `client_id`, `seller_id` y la versión de política. La restricción `empresa_id + sale_id` impide duplicados.

La clasificación se calcula por ficha de cliente (`client_id`). Las sucursales o grupos económicos no se fusionan por nombre ni CUIT de manera implícita; una futura agrupación explícita podrá compartir ciclo sin alterar este criterio seguro.

### Inicio de vigencia

La política comienza el **1 de diciembre de 2026**. Las ventas anteriores se usan para determinar si un cliente es nuevo, recuperado o continuo, pero no generan deuda retroactiva.

## Perfil de vendedor

Ruta propuesta: `/sales-engine/profile`.

### Encabezado

- nombre y rol comercial;
- período visible: mes calendario actual;
- selector de vendedor solo para administradores/jefe;
- comisión destacada como **cobrable acumulada / total generado vigente** desde el inicio de la política;
- aclaración corta: “Disponible según cobros imputados”.
- indicadores secundarios: **generada este mes** y **liberada este mes**, para que un cobro tardío de una venta anterior no desaparezca del análisis.

### Indicadores

1. **Clientes cerrados este mes:** clientes únicos cuya primera venta de un ciclo nuevo o recuperado fue entregada en el mes.
2. **Ventas registradas este mes:** cantidad y neto sin IVA de ventas entregadas del vendedor.
3. **Clientes propios:** clientes cuyo vendedor originador es el perfil.
4. **Clientes asignados:** cartera asignada al perfil, excluyendo propios para evitar doble conteo.
5. **Comisión acumulada:** cobrable / total generado vigente desde el inicio de la política; debajo se muestran generada y liberada durante el mes.
6. **Clientes a recomprar:** clientes en ventana de contacto o recompra atrasada del seguimiento existente.
7. **Clientes a cerrar asignados:** clientes o prospectos con presupuesto vigente asignado al vendedor y todavía no aceptado/rechazado.

### Detalle de comisión

Tabla con cliente, venta/remito, fecha, clasificación, número de compra, base neta, porcentaje, comisión total, comisión disponible, cobrado y estado. Filtros: todas, pendientes de cobro, disponibles completas, ajustadas.

### Acciones

- abrir ficha 360 del cliente;
- abrir cuenta corriente;
- abrir venta/remito;
- abrir WhatsApp cuando haya teléfono;
- abrir misión de recompra o cierre.

## Navegación y permisos

- Motor de ventas pasa a mostrar dos entradas: **Misiones** y **Perfil de vendedor**.
- Un vendedor ve únicamente su perfil y cartera autorizada.
- Solo administradores/jefatura con el permiso sensible `comisiones.ver_todas` pueden seleccionar otro vendedor; `clientes.ver_todos` no alcanza para ver remuneraciones ajenas.
- Los vendedores acceden a su perfil mediante `comisiones.ver_propia`.
- La API no acepta un `seller_id` arbitrario sin validar el permiso.
- Los importes y datos permanecen aislados por `empresa_id`.

## Estados vacíos y coherencia

- Sin ventas: métricas en cero y acciones hacia clientes asignados/presupuestos.
- Sin política: se muestra “Comisiones no configuradas”; nunca se supone 0% silenciosamente.
- Venta sin vendedor identificable: aparece en un reporte administrativo de pendientes, no en un perfil incorrecto.
- Cobro sin imputación: no libera comisión y se informa como saldo sin aplicar en Cuentas corrientes.
- Venta o cliente sin identidad de vendedor inequívoca: se muestra en una bandeja administrativa de pendientes y nunca se atribuye por aproximación.
- Los totales del encabezado deben reconciliar exactamente con el detalle filtrado del mismo período.

## Auditoría y reversibilidad

- La unificación de alias registra valores anteriores y nuevos.
- Crear o recalcular una comisión deja evento de auditoría.
- Cada cálculo conserva política, base y porcentaje utilizados.
- Las migraciones son aditivas; `vendor_commissions` queda disponible temporalmente para rollback, pero deja de ser fuente del nuevo perfil.

## Verificación de aceptación

- Las cuatro identidades históricas se consolidan sin perder ventas ni clientes.
- Una primera y segunda compra nueva aplican 10% y 50%; la tercera aplica 10%.
- Después de más de 90 días, el ciclo recuperado aplica 10%, 30% y luego 10%.
- Una venta entregada y no cobrada muestra `$0 / total`.
- Un cobro parcial libera la proporción exacta.
- Una nota de crédito reduce total y disponible sin duplicar ajustes.
- Un E-cheq recibido mantiene la comisión sin liberar y la habilita únicamente al acreditarse.
- Anular un pago revierte la parte cobrable asociada.
- Un cobro aplicado desde saldo a favor conserva su origen y libera una sola vez.
- Misiones, tienda y pedidos no cambian su comportamiento.
- Perfil propio y selección administrativa respetan permisos y empresa.

## No objetivos de esta fase

- Ejecutar pagos de comisión desde Tesorería.
- Incorporar comisiones al recibo de sueldo.
- Definir premios por meta, margen o categoría.
- Recalcular automáticamente obligaciones históricas anteriores a la vigencia aprobada.
