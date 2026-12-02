# Base de prospectos compartida — Diseño funcional

**Objetivo:** agregar en Motor de ventas una base operativa y compartida para trabajar prospectos sin compra reciente, evitando contactos duplicados entre vendedores.

## Ubicación y alcance

- En `Motor de ventas`, junto a `Presupuestos`, se agrega la pestaña `Base prospectos`.
- La vista es compartida por toda la empresa, no una lista independiente por vendedor.
- Se incluyen personas o empresas que nunca compraron o cuya última compra entregada fue hace más de 90 días.
- Una compra entregada durante los últimos 90 días los excluye automáticamente, aunque todavía existan como lead o tengan presupuestos.

## Fuentes y consolidación

La base se construye con información ya existente en:

1. Clientes registrados.
2. Leads del CRM que todavía no fueron convertidos o descartados.
3. Destinatarios de presupuestos que no tienen una ficha de cliente vinculada.
4. Prospectos capturados por tienda o formularios cuando exista información de contacto utilizable.

Los registros se consolidan en una sola fila. La prioridad para identificar duplicados será: cliente o lead ya vinculado, CUIT/DNI normalizado, teléfono normalizado, correo normalizado y, como último recurso, nombre normalizado. La deduplicación nunca fusionará automáticamente dos fichas maestras: solo evita mostrarlas repetidas en esta vista.

## Información visible

Cada prospecto mostrará:

- Nombre o razón social.
- Teléfono y acceso directo a WhatsApp cuando el número sea válido.
- Correo electrónico.
- Rubro.
- Origen de la información.
- Última compra y días sin comprar, o `Nunca compró`.
- Cantidad de presupuestos, último presupuesto, importe y estado.
- Observaciones editables.
- Estado de contacto de la ronda actual.
- Nombre del vendedor que lo contactó y fecha/hora del contacto.

Habrá búsqueda y filtros por rubro, origen, con/sin datos de contacto y contactado/pendiente.

## Ronda compartida de contacto

- Los pendientes aparecen primero; los contactados quedan al final.
- Al marcar `Contactado`, el sistema registra usuario, fecha y hora de forma auditable.
- La marca es compartida: todos los vendedores ven inmediatamente quién realizó el contacto.
- La fila no desaparece; se mueve al bloque final para conservar el contexto de la ronda.
- Cuando ya no quede ningún prospecto pendiente en la ronda, el sistema cierra esa ronda y abre una nueva con todos desmarcados.
- El historial anterior no se borra: cada nueva ronda conserva quién contactó a quién y cuándo.
- Los prospectos incorporados mientras una ronda está abierta ingresan como pendientes en esa misma ronda.
- La apertura de la siguiente ronda ocurre de forma atómica al marcar el último pendiente, evitando que dos vendedores generen reinicios simultáneos.

## Observaciones y eliminación

- Las observaciones se guardan sobre la entidad correspondiente cuando existe una ficha de cliente o lead.
- Para prospectos provenientes solo de presupuestos o formularios, se conserva una observación propia de prospección.
- `Eliminar` significa `Excluir de Base prospectos`, no borrar clientes, leads, ventas ni presupuestos.
- La exclusión exige un motivo breve, registra quién la hizo y permite restaurar el prospecto.
- Si el motivo es que ya compra, una compra reciente lo excluirá naturalmente; si luego supera 90 días sin comprar, podrá volver a ingresar.
- Si fue excluido por rechazo definitivo, permanecerá fuera hasta que un responsable lo restaure manualmente.

## Orden y prioridad

Dentro de los pendientes se prioriza:

1. Nunca compraron pero recibieron un presupuesto.
2. Clientes con más de 90 días sin compra, empezando por los más antiguos.
3. Leads y formularios sin presupuesto.

Los contactados se ordenan por fecha de contacto, mostrando primero el más reciente dentro del bloque final.

## Seguridad e integridad

- Todas las lecturas y escrituras se limitan por empresa.
- Marcar contacto, editar observaciones y excluir requieren usuario autenticado con acceso al Motor de ventas.
- No se cuentan borradores ni pedidos anulados como compras; la referencia será una venta/pedido entregado válido.
- La lista se recalcula con los datos comerciales actuales, pero los contactos y exclusiones se guardan como historial durable.

## Criterios de aceptación

- Un cliente con una compra entregada hace 89 días no aparece; con 91 días sí aparece.
- Un cliente sin compras aparece como `Nunca compró`.
- Un mismo teléfono presente en lead y presupuesto se muestra una sola vez y reúne ambos datos.
- Al marcar una fila, todos los usuarios ven vendedor y hora, y la fila baja al final.
- Al marcar el último pendiente comienza una nueva ronda sin perder el historial anterior.
- Excluir una fila no elimina información comercial y queda auditado.
- Un prospecto excluido como `ya compra` puede regresar automáticamente después de 90 días sin nuevas compras.

