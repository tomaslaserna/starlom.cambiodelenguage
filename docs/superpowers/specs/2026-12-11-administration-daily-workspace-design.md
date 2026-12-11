# Administración diaria — diseño aprobado

## Intención

Reemplazar la Administración actual por un espacio cotidiano, directo y confiable para entender la posición de la empresa, registrar gastos, manejar cuentas y cancelar obligaciones sin recorrer páginas auxiliares. La experiencia debe servirle a una persona que administra la empresa todos los días, no sólo a quien interpreta reportes contables.

La interfaz se reconstruirá; el motor financiero existente, sus históricos y sus reglas de auditoría se conservarán y simplificarán desde la presentación.

## Objetivos

- Mostrar en la entrada de Administración una lectura ejecutiva de control y patrimonio.
- Reducir la navegación a cuatro destinos: Administración, Resultados, Tesorería y Obligaciones.
- Resolver las acciones frecuentes dentro de la pantalla correspondiente mediante formularios breves, paneles o diálogos.
- Tomar automáticamente ventas, costos de mercadería, cobros, cuentas por cobrar y stock desde sus fuentes operativas actuales.
- Permitir gastos ocasionales con concepto y detalle.
- Mostrar cada cuenta de tesorería, su saldo y sus movimientos, y permitir administrar sus datos.
- Registrar pagos parciales o totales de obligaciones indicando la cuenta de salida.
- Mantener la diferencia conceptual entre resultado, caja, deuda y patrimonio aunque el flujo para el usuario sea único.

## No objetivos

- No reemplazar la contabilidad fiscal ni convertir el ERP en un sistema contable formal.
- No reconstruir patrimonio histórico a partir de saldos actuales.
- No borrar históricos, movimientos ni tablas productivas existentes.
- No permitir editar el saldo de una cuenta como si fuera un dato libre.
- No exigir conciliación o cierre mensual para consultar el resultado gerencial.
- No mantener las pantallas antiguas como una segunda experiencia paralela una vez validado el reemplazo.

## Antipatrón a evitar

El rediseño fracasaría si para registrar un gasto, pagar un sueldo, editar una cuenta o revisar el origen de una cifra el usuario debe abandonar la sección actual y atravesar páginas técnicas. También fracasaría si simplifica la vista ocultando diferencias reales entre costo, pago, obligación y saldo.

## Enfoques considerados

### 1. Reducir la pantalla actual

Conservar las cinco vistas actuales y retirar cuadros secundarios. Es rápido, pero mantiene la arquitectura que originó el problema: demasiados conceptos, navegación por parámetros y acciones dispersas.

### 2. Reconstruir la experiencia y conservar el motor financiero — elegido

Crear una nueva arquitectura de pantallas y acciones sobre las fuentes, tablas y controles ya existentes. Permite simplificar mucho el uso sin arriesgar pagos, históricos, permisos ni auditoría.

### 3. Reescribir interfaz y modelo financiero

Crear tablas y circuitos nuevos desde cero. Se descartó porque duplicaría información, exigiría migraciones riesgosas y no aporta una mejora visible respecto del enfoque elegido.

## Arquitectura de navegación

El grupo lateral `Administración` tendrá cuatro accesos reales, compatibles con abrir en una pestaña nueva:

1. `Administración` → `/administration`
2. `Resultados` → `/administration/results`
3. `Tesorería` → `/administration/treasury`
4. `Obligaciones` → `/administration/obligations`

Se eliminan del menú los accesos independientes `Control` y `Patrimonio`; ambos se integran en la portada. Las rutas auxiliares antiguas dejarán de ser el camino principal. Durante la transición podrán redirigir a la sección nueva equivalente para no romper marcadores.

Todas las páginas mantienen el selector de período cuando la cifra depende de un mes. El período elegido se conserva al navegar entre secciones.

## 1. Administración — control y patrimonio

La portada responde tres preguntas: cuánto tiene Starlim, cuánto debe y qué necesita atención.

### Primera lectura

- Disponible en cuentas.
- Cuentas por cobrar.
- Stock valorizado.
- Obligaciones pendientes.
- Patrimonio neto observable: disponible + créditos + stock − obligaciones.
- Resultado gerencial del mes.

Cada cifra tendrá una aclaración breve sobre su composición y será clickeable hacia su sección de origen.

### Prioridades

Una sola lista de intervención, ordenada por urgencia:

- obligaciones vencidas;
- obligaciones que vencen en siete días;
- E-cheqs próximos a debitarse;
- cuentas sin saldo inicial o con datos incompletos;
- diferencias de conciliación existentes;
- ventas sin costo suficiente para calcular un resultado confiable.

Si no hay pendientes, la sección lo dirá explícitamente. No se mostrarán tarjetas decorativas sin una decisión asociada.

### Lectura patrimonial

Se mostrará la composición de activos observables y pasivos actuales, sin presentarla como balance contable histórico. La fecha de captura será visible.

## 2. Resultados

La sección comienza directamente con `Resultado gerencial del período`.

### Estructura

1. Ventas netas.
2. Costo de mercadería vendida.
3. Margen bruto.
4. Gastos operativos recurrentes.
5. Gastos ocasionales.
6. Resultado gerencial.

El desglose se presenta como una secuencia legible y no como tarjetas aisladas. Se muestra también el porcentaje de margen y la comparación con el período anterior cuando existe una base válida.

### Gasto ocasional

Un botón `+ Gasto ocasional` abre un formulario dentro de la misma pantalla con:

- fecha;
- concepto;
- importe;
- detalle obligatorio;
- estado: `Pagado ahora` o `Pendiente de pago`;
- cuenta de salida, sólo si se pagó ahora;
- vencimiento, sólo si queda pendiente.

Una sola confirmación resuelve la intención del usuario, pero internamente conserva la separación:

- siempre registra el costo en Resultados;
- si está pagado, crea el egreso auditado en Tesorería;
- si queda pendiente, crea la obligación correspondiente;
- nunca duplica el costo al pagar posteriormente la obligación.

### Eliminaciones

- Se elimina el cuadro `Condiciones de cierre`.
- Se eliminan accesos que llevan a una página aparte para una carga sencilla.
- Los costos recurrentes existentes se pueden consultar y editar desde un panel secundario de la misma sección.

## 3. Tesorería

Tesorería prioriza saldos reales y movimientos comprensibles.

### Cuentas

Cada cuenta muestra:

- nombre;
- banco, caja o billetera;
- moneda;
- saldo actual;
- ingresos del período;
- egresos del período;
- última actividad.

Acciones dentro de la misma página:

- agregar cuenta;
- editar nombre, banco, tipo y moneda;
- consultar movimientos;
- registrar egreso manual;
- transferir fondos entre cuentas.

Editar una cuenta nunca modifica su saldo. Un ajuste de saldo se registra como movimiento explícito, con motivo, fecha y usuario.

### Movimientos

- Los ingresos provenientes de cobros se incorporan automáticamente desde el registro de pagos.
- Los egresos se generan desde pagos de obligaciones o se cargan manualmente.
- Las transferencias generan salida y entrada vinculadas, sin alterar el total consolidado.
- La lista puede filtrarse por cuenta, fecha, ingreso/egreso y texto.
- Cada fila identifica su origen: cobro, obligación, E-cheq, transferencia o carga manual.

La conciliación sigue disponible como información secundaria de cada cuenta, pero no domina el flujo cotidiano.

## 4. Obligaciones

La sección reúne todo lo que Starlim debe pagar:

- sueldos;
- E-cheqs emitidos a cubrir;
- proveedores;
- impuestos y servicios;
- gastos ocasionales pendientes;
- otras obligaciones manuales.

### Primera lectura

- total pendiente;
- vencido;
- vence hoy;
- vence en siete días;
- próximo compromiso relevante.

### Lista operativa

La lista se agrupa por estado y se puede filtrar por tipo, vencimiento, beneficiario y cuenta prevista. Cada obligación muestra importe original, pagado, pendiente y vencimiento.

### Registrar pago

La acción `Pagar` abre un panel en la misma página:

- importe sugerido igual al saldo, pero editable para pagos parciales;
- fecha;
- cuenta de salida;
- referencia y detalle;
- confirmación del saldo restante.

Al confirmar:

- se registra la aplicación contra la obligación;
- se genera el egreso en la cuenta elegida;
- se actualiza el estado a parcial o pagado;
- se conserva trazabilidad del usuario y de cualquier reversión.

En un E-cheq, la confirmación representa el débito real en la fecha indicada. Programarlo no disminuye caja.

## Datos y fuentes de verdad

Se reutilizan los circuitos existentes:

| Información | Fuente |
| --- | --- |
| Ventas | Pedidos entregados y documentos internos/fiscales vigentes |
| Costo de mercadería | Snapshot de costo de líneas; costo de producto sólo como respaldo |
| Cobros | Pagos válidos de clientes |
| Cuentas por cobrar | Libro de cuenta corriente |
| Stock valorizado | Movimientos de stock y costo vigente |
| Cuentas y saldos | Cuentas y movimientos de tesorería |
| Sueldos y gastos recurrentes | Configuración mensual vigente |
| E-cheqs emitidos | Cartera de E-cheqs salientes |
| Proveedores | Compras y pagos vinculados |

Sólo se agrega persistencia nueva si las tablas existentes no permiten enlazar de forma idempotente un gasto ocasional con su obligación o movimiento de tesorería.

## Permisos y seguridad

- Se conservan los permisos actuales separados para lectura y escritura de resultados, tesorería, obligaciones y patrimonio.
- La portada muestra únicamente cifras para las que el usuario tenga permiso; no filtra datos sensibles desde el navegador.
- Toda mutación valida empresa, permiso, cuenta y estado en el servidor.
- Las nuevas tablas, si fueran necesarias, tendrán aislamiento por empresa, RLS y políticas específicas.

## Reglas de integridad

- Registrar un pago afecta exactamente una obligación y una cuenta.
- Un pago parcial conserva el saldo pendiente.
- Programar no equivale a pagar.
- Cuando una obligación se instrumenta con un E-cheq emitido, la obligación original queda vinculada y deja de integrar el pendiente; el E-cheq pasa a representar el pasivo a cubrir. Ambos registros permanecen visibles, pero el pasivo se cuenta una sola vez.
- Un costo se contabiliza una vez, aunque después genere obligación y pago.
- Los movimientos confirmados no se editan silenciosamente: se revierten con motivo.
- Las acciones de confirmación son idempotentes para evitar dobles pagos por reintento.
- Una transferencia no cambia el efectivo consolidado.
- Un pago o transferencia con saldo insuficiente no se bloquea: exige advertencia explícita y confirmación, y la cuenta puede quedar negativa.
- El patrimonio mostrado es una posición observable actual, no un balance certificado.

## Monedas

- Las cuentas pueden utilizar monedas distintas de ARS.
- Los saldos se muestran y totalizan por moneda; no se suman monedas heterogéneas.
- No se convierte automáticamente a ARS ni se inventa una cotización.
- El patrimonio principal en ARS excluye las cuentas en otras monedas y lo informa claramente; cada moneda adicional aparece en una línea separada.

## Tratamiento de IVA en gastos ocasionales

El formulario solicita importe final, condición fiscal y alícuota. Cuando el IVA es recuperable, Resultados reconoce el importe neto y separa el crédito fiscal. Cuando no es recuperable o no existe comprobante válido, reconoce el importe total como gasto. Tesorería y Obligaciones siempre operan por el importe final efectivamente pagado o adeudado.

## Experiencia móvil y escritorio

- Las acciones primarias permanecen visibles sin tablas excesivamente anchas.
- En móvil, las filas operativas se convierten en tarjetas y los formularios se abren en paneles desplazables que bloquean el fondo.
- En escritorio, el resumen usa una grilla amplia y las acciones laterales no sacan al usuario de contexto.
- Estados de carga, error y confirmación son visibles en la misma sección.

## Transición

1. Construir y verificar la nueva experiencia en localhost sobre las fuentes reales de lectura, sin registrar datos productivos de prueba.
2. Probar cálculos y mutaciones con fixtures y una base aislada.
3. Presentar la versión local para revisión visual y funcional.
4. Corregir lo observado.
5. Aplicar sólo las migraciones imprescindibles.
6. Publicar la nueva navegación y las cuatro páginas.
7. Redirigir rutas antiguas y retirar componentes obsoletos después de verificar producción.

## Criterios de aceptación

- Desde cualquiera de las cuatro secciones se entiende la situación sin visitar otra página para una acción simple.
- Un gasto ocasional pagado aparece una sola vez en Resultados y como egreso en la cuenta elegida.
- Un gasto ocasional pendiente aparece una sola vez en Resultados y como obligación pagable.
- Los cobros registrados aumentan la cuenta correspondiente automáticamente.
- Un pago parcial reduce cuenta y obligación por el mismo importe.
- La portada reconcilia sus cifras con Resultados, Tesorería y Obligaciones.
- Control y Patrimonio dejan de existir como destinos separados.
- `Condiciones de cierre` no aparece.
- La navegación funciona en pestañas nuevas y en móvil.
- Ningún histórico se borra ni se vuelve a cargar.

## Decisiones delegadas al constructor

- Componentes visuales exactos, siempre que respeten el sistema de diseño existente.
- Orden interno de consultas y división de componentes.
- Si un enlace técnico antiguo se redirige de inmediato o durante una versión de transición.
- Necesidad de una migración mínima para idempotencia, determinada después de auditar el esquema productivo.
