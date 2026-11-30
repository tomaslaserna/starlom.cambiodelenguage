# Motor de ventas: recontacto y pestañas de misiones

## Intención

Concentrar el seguimiento comercial diario en el Motor de ventas. La clasificación basada en consumo no debe existir como una segunda lógica ni como una segunda bandeja operativa dentro de Base de datos.

## Objetivos

- Usar `getCustomerFollowUp()` como única fuente para frecuencia de compra, recompra esperada, riesgo y pérdida.
- Mostrar las misiones en tres pestañas: **Presupuestos**, **Recompra** y **Reactivación**.
- Mantener el cierre y la reprogramación de misiones existentes.
- Ocultar una misión de cliente cuando exista una compra posterior a su cierre.
- Retirar la pantalla duplicada de Seguimiento clientes sin romper enlaces anteriores.

## No objetivos

- No crear una tabla nueva de seguimientos.
- No duplicar cálculos de frecuencia o clasificación de clientes.
- No convertir clientes con menos de dos compras entregadas en misiones automáticas.
- No cambiar la lógica de asignación de clientes por vendedor ni los permisos actuales.

## Fuente única y clasificación

`getCustomerFollowUp()` seguirá calculando el ritmo exclusivamente con compras entregadas. `getVendorClients()` continuará recortando ese resultado según la cartera visible para cada operador.

Las misiones se clasificarán así:

- **Presupuestos:** presupuestos, leads/prospectos y listas de precios enviadas.
- **Recompra:** clientes de los grupos `contactar` y `riesgo`.
- **Reactivación:** clientes del grupo `perdido`.
- `sin_historial` no genera una misión automática porque no tiene dos compras entregadas para inferir frecuencia.

Cada misión tendrá una clasificación explícita de pestaña para que la interfaz no vuelva a inferirla por textos o etiquetas.

## Experiencia del operador

El bloque “Misiones de hoy” mostrará tres pestañas con sus contadores. Al seleccionar una pestaña se visualizarán únicamente sus misiones, conservando prioridad, motivo, detalle, WhatsApp, enlace de acción y formulario de cierre/recontacto.

La pestaña inicial será **Presupuestos**, salvo que la URL indique `?tab=recompra` o `?tab=reactivacion`. Esto permite que enlaces internos lleven al operador directamente al contexto correcto.

La categoría visual actualmente llamada “Recompra” pasará a llamarse **Recontacto de clientes** donde corresponda, sin alterar la clasificación de fondo.

## Eliminación de la duplicación

- “Seguimiento clientes” se quitará del submenú Base de datos.
- `/customers/follow-up` redirigirá a `/sales-engine?tab=recompra`.
- La antigua página dejará de crear recordatorios paralelos en Inicio y Calendario.
- Las misiones seguirán guardando su resolución y próxima fecha en el historial existente de `sales_mission_completions`.

## Enfoques considerados

1. **Centralizar interfaz y reutilizar la lógica existente — elegido.** Mantiene `getCustomerFollowUp()` como fuente única, organiza el Motor por intención comercial y elimina la bandeja duplicada.
2. Mantener ambas pantallas consumiendo la misma función. Evita duplicar el cálculo, pero conserva dos lugares operativos y dos maneras distintas de cerrar seguimientos.
3. Copiar la clasificación dentro del Motor. Se descarta porque produciría divergencias entre Base de datos y Motor de ventas.

## Criterios de aceptación

- Un cliente aparece en la misma categoría de consumo que produciría `getCustomerFollowUp()`.
- Un cliente `contactar` o `riesgo` aparece solo en Recompra.
- Un cliente `perdido` aparece solo en Reactivación.
- Leads, listas y presupuestos aparecen solo en Presupuestos.
- Los contadores corresponden a las misiones visibles de cada pestaña.
- Completar y reprogramar una misión conserva el comportamiento actual.
- Una compra posterior elimina el recontacto programado.
- La URL antigua redirige al Motor y el menú ya no ofrece Seguimiento clientes.
