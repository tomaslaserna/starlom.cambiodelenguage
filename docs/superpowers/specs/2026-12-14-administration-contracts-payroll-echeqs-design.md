# Administración — contratos, sueldos, E-cheqs y cuentas de proveedores

## Intención

Extender la Administración diaria para que todo compromiso económico de Starlim nazca de una fuente identificable y termine en un único circuito de obligaciones y tesorería. Sueldos, contratos, compras a proveedores y E-cheqs deben verse y operarse desde la misma agenda, sin aprobaciones antiguas, doble contabilización ni recordatorios cargados a mano.

El resultado debe permitir saber qué se debe, por qué se debe, cuándo vence, cómo se canceló frente al beneficiario y cuándo impactará realmente en el banco.

## Objetivos

- Completar el circuito de sueldos con una acción `Confirmar y pagar` dentro de Obligaciones.
- Agregar `Contratos` como submenú de Administración para préstamos, alquileres, servicios, seguros y otros compromisos periódicos.
- Convertir cada cuota contractual exigible en una obligación mensual idempotente.
- Incorporar un bloque operativo de E-cheqs emitidos en Obligaciones y Tesorería.
- Permitir que un E-cheq cancele la cuenta corriente de un proveedor al emitirse, pero continúe como compromiso financiero hasta su débito bancario.
- Generar agenda y notificaciones automáticas desde vencimientos reales, sin duplicar tareas manuales.
- Conservar trazabilidad de cambios, pagos parciales, devoluciones, anulaciones e instrumentos reemplazados.

## No objetivos

- No calcular aumentos por IPC, índices, porcentajes ni fórmulas contractuales.
- No aplicar actualizaciones automáticas de alquileres o contratos.
- No reemplazar la contabilidad fiscal ni emitir comprobantes por una cuota contractual.
- No borrar movimientos, obligaciones pagadas ni cuotas históricas cuando se modifica o cancela un contrato.
- No descontar caja al programar una cuota ni al emitir un E-cheq.
- No reactivar el circuito general de Solicitudes y aprobaciones.

## Regla sobre actualizaciones manuales

Los contratos guardan importes fijos. Una actualización se carga manualmente indicando desde qué cuota o mes rige. El cambio afecta solamente cuotas futuras todavía no materializadas o, mediante una corrección explícita y auditada, cuotas abiertas no pagadas. Nunca reescribe cuotas pagadas, E-cheqs emitidos ni movimientos de tesorería.

## Enfoques considerados

### 1. Generación mensual desde una fuente contractual — elegido

El contrato es la fuente permanente. El sistema materializa una obligación cuando la cuota entra en la ventana operativa. Calendario y proyección pueden leer todo el cronograma sin llenar Obligaciones con años futuros. Es el enfoque que mejor conserva una bandeja cotidiana y permite cambios manuales hacia adelante.

### 2. Crear todas las obligaciones al firmar

Da visibilidad inmediata de cada cuota, pero mezcla deuda exigible con compromisos lejanos, agranda innecesariamente la agenda y vuelve costosa cualquier modificación futura.

### 3. Crear sólo recordatorios recurrentes

Es más simple, pero no alimenta resultados, patrimonio, proveedores ni tesorería. Se descarta porque mantendría dos circuitos sin reconciliación.

## Modelo operativo común

```text
Fuente
  ├─ Sueldo confirmado
  ├─ Cuota de contrato
  ├─ Compra a proveedor
  └─ Obligación manual
          ↓
Obligación abierta
          ↓
  ├─ Pago directo → egreso de Tesorería
  └─ E-cheq emitido → cancela al beneficiario y crea compromiso bancario
                              ↓
                    Débito real en Tesorería
```

Una obligación puede estar pendiente, parcialmente pagada, instrumentada con E-cheq, pagada, anulada o reemplazada. La fuente y el instrumento quedan vinculados para que el pasivo se compute una sola vez.

## Navegación

Administración queda con estos submenús:

1. Administración
2. Resultados
3. Tesorería
4. Obligaciones
5. Contratos

`Contratos` será una ruta real y podrá abrirse en otra pestaña. Su contador lateral mostrará únicamente contratos que requieren una acción: próxima cuota sin datos, contrato por vencer o inconsistencia.

## 1. Sueldos: confirmar y pagar

### Período visible

Cada fila debe decir de forma inequívoca el período devengado, por ejemplo:

> Sueldo correspondiente a diciembre de 2026 · vence 01/01/2027

La estimación automática sigue existiendo, pero no se presenta como deuda confirmada. Se etiqueta `Estimado` hasta que un operador confirma el importe.

### Acción primaria

La fila estimada tendrá `Confirmar y pagar`. El panel solicita:

- período salarial, precargado con el mes de origen;
- importe real a pagar;
- nota obligatoria si difiere del sueldo base configurado;
- fecha de pago;
- cuenta de salida;
- referencia opcional.

También permite `Confirmar como obligación` sin pagarla inmediatamente. Esa acción materializa la deuda y permite pago parcial posterior.

### Efectos

- Confirmar crea una obligación salarial única para empleado y período.
- Confirmar y pagar crea la obligación y el egreso en una sola transacción.
- Un pago parcial deja saldo pendiente.
- El período, importe confirmado y usuario quedan auditados.
- Aguinaldo, cargas u otros conceptos no se suman silenciosamente al pago: si corresponden, se muestran como componentes separados y deben confirmarse.
- Reintentar la misma confirmación no duplica obligación ni egreso.

## 2. Contratos

### Ficha de contrato

Campos obligatorios:

- nombre o concepto;
- tipo: alquiler, préstamo, servicio, seguro u otro;
- contraparte o proveedor, cuando corresponda;
- fecha de inicio;
- cantidad de cuotas o fecha final;
- importe fijo por cuota;
- día de vencimiento mensual;
- moneda;
- categoría de resultado;
- tratamiento: gasto del período, amortización de deuda o sólo compromiso financiero;
- cuenta prevista opcional;
- notas.

Campos operativos:

- estado: borrador, activo, finalizado o cancelado;
- próxima cuota;
- cuotas totales, pagadas y pendientes;
- total contractual informativo;
- historial de cambios.

No habrá un campo de fórmula de ajuste en la primera versión.

En contratos de préstamo, cada cuota separa `capital` e `interés`. El capital reduce el pasivo financiero y no se registra como gasto; únicamente el interés impacta en Resultados. La suma de ambos componentes debe coincidir con el total de la cuota. Si un préstamo no devenga interés, el componente de interés es cero.

### Cronograma

El sistema calcula el cronograma completo para consulta y proyección, pero sólo materializa una obligación cuando la cuota entra en la ventana de 30 días anteriores a su vencimiento. Un proceso diario y las lecturas de Contratos/Obligaciones ejecutan la misma operación idempotente para evitar depender de una única tarea programada.

La fecha de la primera cuota se informa explícitamente; no se infiere de la fecha de firma. Para las siguientes cuotas se conserva el día elegido y, cuando el mes no lo contiene, se utiliza su último día. Un contrato cargado con fecha anterior no genera deuda histórica automáticamente: el operador indica cuál es la próxima cuota impaga y desde allí comienza el cronograma administrado por el ERP.

Cada cuota tiene una clave estable compuesta por empresa, contrato y número de cuota. Esto impide duplicados aunque el proceso se ejecute varias veces.

### Modificar un contrato

- Cambiar el importe requiere indicar desde qué cuota futura rige.
- Cuotas pagadas o instrumentadas son inmutables.
- Una cuota abierta ya generada sólo cambia mediante corrección explícita, con motivo.
- Cancelar el contrato evita futuras cuotas, pero conserva todas las ya generadas y pagadas.
- Finalizar ocurre automáticamente al completar la última cuota, salvo que exista saldo abierto.

### Pantalla

La portada muestra:

- contratos activos;
- cuota mensual comprometida;
- próximos vencimientos;
- contratos próximos a finalizar;
- contratos con información incompleta.

La lista permite buscar, filtrar por tipo/contraparte/estado y abrir una ficha 360° con cronograma e historial.

## 3. E-cheqs emitidos

### Bloque operativo

Obligaciones tendrá un bloque o filtro específico `E-cheqs emitidos` con:

- número;
- beneficiario;
- proveedor vinculado;
- fecha de débito;
- importe;
- banco/cuenta emisora;
- obligación o compras canceladas;
- estado: emitido, aceptado, debitado, rechazado o cancelado.

### Emisión contra una obligación común

Al instrumentar una obligación con E-cheq:

- la obligación original deja de integrar el pendiente;
- el E-cheq pasa a representar el pasivo financiero;
- no se descuenta saldo bancario todavía;
- ambos registros siguen visibles y vinculados.

### Emisión a un proveedor

La acción `Pagar con E-cheq` permite elegir proveedor, monto, fecha de débito, cuenta emisora y número. El sistema propone aplicar el importe por antigüedad a las compras abiertas del proveedor; el operador puede revisar la distribución antes de confirmar.

Al confirmar:

- se registran las imputaciones contra compras concretas;
- la cuenta corriente del proveedor disminuye por el importe emitido;
- nace el E-cheq saliente por el mismo importe;
- no se genera todavía un egreso de banco;
- el total imputado debe coincidir exactamente con el monto del E-cheq.

Se agrega una relación durable E-cheq ↔ compras para poder revertir correctamente.

### Débito, cancelación o rechazo

- `Debitado`: registra una única salida en la cuenta emisora y cierra el E-cheq. No vuelve a tocar la cuenta del proveedor.
- `Cancelado` o `Rechazado`: revierte las imputaciones y repone la deuda de las compras al proveedor. No crea salida bancaria.
- Si existió un débito erróneo, se corrige mediante movimiento inverso auditado, nunca editando el original.

## 4. Cuenta corriente de proveedores

La fuente de deuda continúa siendo cada compra recibida y sus pagos/imputaciones. La ficha 360° del proveedor agregará:

- saldo total;
- compras abiertas;
- pagos directos;
- E-cheqs emitidos aplicados;
- E-cheqs pendientes de débito;
- devoluciones o instrumentos rechazados.

Para AFASON y proveedores similares, el saldo comercial se considera cancelado al entregar el E-cheq. El compromiso sigue apareciendo en Obligaciones/Tesorería hasta el débito.

No se permitirá un saldo comercial negativo por sobreaplicación: cualquier excedente deberá quedar explícitamente como anticipo a proveedor o no confirmarse.

En la primera versión, un E-cheq no puede superar el total de compras seleccionadas. Los anticipos a proveedores quedan fuera de alcance hasta contar con un circuito específico de saldos a favor.

## 5. Calendario y notificaciones

Contratos, cuotas y E-cheqs son fuentes de agenda del sistema. No se crearán recordatorios manuales duplicados por cada lectura.

### Eventos derivados

- Cuota contractual: aviso 7 días antes y el día del vencimiento.
- E-cheq saliente: aviso 3 días antes y el día del débito.
- Contrato: aviso 30 días antes de la última cuota.
- Sueldo confirmado pendiente: aviso el día de vencimiento.

Los eventos se muestran en el calendario como actividades de sistema, con enlace directo al contrato, obligación o E-cheq. Se marcan resueltos automáticamente cuando cambia el estado de origen.

### Destinatarios

Las notificaciones llegan según el origen: contratos y sueldos a usuarios activos con permiso de escritura de Obligaciones; E-cheqs a usuarios con permiso de escritura de Tesorería. No se exige poseer ambos permisos y no se envían a todos los operadores. Si el vencimiento continúa abierto, se reiteran cada cinco días siguiendo la regla ya usada para cobranzas vencidas.

Un sueldo puede confirmarse y pagarse antes de finalizar el mes devengado. La interfaz lo identifica como pago anticipado del período y exige confirmación explícita; nunca cambia el período salarial por la fecha efectiva del pago.

## Datos y persistencia

### Nuevas entidades

- `admin_contracts`: cabecera, contraparte, vigencia, importe, moneda, regla mensual, estado y auditoría.
- `admin_contract_revisions`: cambios manuales con vigencia desde una cuota futura.
- `admin_contract_installments`: cuotas materializadas, número, período, vencimiento, importe y obligación vinculada.
- `admin_outgoing_echeq_allocations`: imputación de un E-cheq saliente a una o varias compras.

### Entidades reutilizadas

- `admin_cost_obligations` y pagos vinculados para obligaciones confirmadas.
- `admin_outgoing_echeqs` para compromisos salientes.
- `purchases`, `payments` y cuenta corriente de proveedores para deuda comercial.
- `admin_treasury_movements` para salidas reales.
- `calendar_activities` o su modelo derivado para la presentación unificada de agenda.

Las nuevas tablas estarán aisladas por empresa, con claves foráneas compuestas cuando corresponda, RLS restrictiva para `starlim_app` y permisos explícitos. Las mutaciones sensibles se ejecutarán en el servidor dentro de transacciones.

## Reglas de integridad

- Una cuota contractual genera como máximo una obligación.
- Una obligación confirmada se contabiliza una sola vez.
- Emitir un E-cheq no reduce caja.
- Un E-cheq imputado reduce deuda comercial exactamente por su monto.
- En préstamos, capital e interés suman exactamente la cuota; sólo el interés afecta Resultados.
- Los pagos contractuales se realizan desde una cuenta de la misma moneda. No hay conversión automática ni cotización implícita.
- El E-cheq pasa a representar el pasivo sin duplicar la obligación original.
- El débito bancario no vuelve a reducir la deuda comercial.
- Cancelar o rechazar un E-cheq restaura exactamente sus imputaciones.
- Todo pago parcial conserva saldo y origen.
- No se modifican movimientos confirmados; se revierten.
- Las operaciones usan una clave de idempotencia para tolerar reintentos.
- No se puede pagar una estimación salarial sin confirmar su importe y período.
- Cambios contractuales manuales no alteran cuotas pagadas o instrumentadas.

## Permisos

- Lectura de Contratos: permiso de obligaciones administrativas.
- Crear/editar contratos: permiso de escritura de obligaciones.
- Confirmar sueldos: permiso de escritura de sueldos y obligaciones.
- Emitir E-cheqs: permiso de escritura de obligaciones y tesorería.
- Confirmar débito: permiso de tesorería.
- Ver detalle salarial: conserva la protección especial de sueldos.

## Transición

1. Crear las nuevas tablas y permisos sin modificar datos históricos.
2. Completar el flujo `Confirmar y pagar` de sueldos.
3. Incorporar Contratos y materialización mensual.
4. Integrar eventos derivados al calendario y push.
5. Agregar emisión e imputación de E-cheqs a proveedores.
6. Mostrar E-cheqs salientes en Obligaciones/Tesorería y ficha de proveedor.
7. Verificar AFASON con una simulación aislada antes de registrar un instrumento real.
8. Publicar por etapas compatibles; cada etapa debe mantener operativa la Administración existente.

## Criterios de aceptación

- Un sueldo estimado muestra su período y puede confirmarse/pagarse sin salir de Obligaciones.
- Un préstamo de seis cuotas genera exactamente seis vencimientos y sólo materializa las cuotas dentro de la ventana operativa.
- Modificar manualmente una cuota futura no altera cuotas históricas.
- Una cuota de alquiler aparece en Calendario y Obligaciones sin carga duplicada.
- Emitir un E-cheq a AFASON reduce su saldo comercial y no reduce Santander/Galicia hasta el débito.
- Debitar el E-cheq genera una sola salida bancaria.
- Rechazarlo restaura exactamente las compras imputadas.
- El calendario no acumula recordatorios duplicados y deja de mostrar eventos resueltos.
- Ninguna acción redirige a Solicitudes y aprobaciones.
- Los totales de obligaciones, proveedor y tesorería reconcilian antes y después de cada transición.

## Decisiones delegadas al constructor

- Componentes visuales exactos dentro del sistema de diseño actual.
- División interna de servicios, consultas y acciones.
- Nombres técnicos de índices y restricciones.
- Si los eventos derivados se materializan en `calendar_activities` o se ensamblan mediante un lector unificado, siempre que sean idempotentes, enlazables y compatibles con push.
