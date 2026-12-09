# Notificaciones push accionables

## Intención

Las notificaciones deben funcionar como un embudo de trabajo diario: pocas, legibles y dirigidas solamente a la persona que debe actuar. El sistema no debe reenviar archivos históricos de deudas ni informar a todos los operadores sobre tareas ajenas.

## Regla general

- Cada hecho genera como máximo una notificación por dispositivo y fecha relevante.
- Las señales comerciales diarias salen a las 09:00 de `America/Argentina/Buenos_Aires`; los recordatorios de calendario respetan su hora exacta.
- El mensaje nombra al cliente y la acción, sin depender de números internos de remito o presupuesto.
- El destinatario es el vendedor responsable del hecho. Si no existe un vendedor activo resoluble, la señal se deriva a administradores activos como excepción para evitar que se pierda silenciosamente.
- La tabla de entregas conserva la deduplicación por dispositivo y `event_key`.

## Eventos

### Cobranzas

Se notifica sólo cuando la fecha de vencimiento de una venta pendiente es hoy. No se repite por días de atraso. Se resuelve al vendedor comercial de la venta mediante `sales.seller_name`; si no puede resolverse, se usa el vendedor asignado del cliente y finalmente el fallback administrativo.

Texto: `Cobrar a {cliente} hoy` / `Hoy vence una venta de {cliente}. Recordá gestionar el cobro.`

### Recompra

Se notifica cuando `expectedNextPurchase` es hoy y el cliente sigue dentro de la cartera de un vendedor. No se notifican diariamente los clientes atrasados.

Texto: `Recompra de {cliente}` / `Hoy {cliente} debería volver a pedir. Contactalo para anticipar la compra.`

### Presupuestos

Se notifica sólo el día de vencimiento de un presupuesto pendiente, al `seller_id` del presupuesto.

Texto: `Presupuesto de {cliente}` / `Hoy vence el presupuesto de {cliente}. Es una oportunidad de cierre.`

### Recontactos y prospectos

Se notifican en la fecha registrada en Motor de ventas: `sales_mission_completions.next_followup_on`, `crm_leads.next_followup` y seguimientos de listas. El destinatario es el vendedor asociado a la misión, lead o lista.

Texto: `Recontactar a {cliente}` con el motivo breve correspondiente.

### Calendario

Mantiene el envío a la hora exacta al asignado o, en actividades personales, al propietario. El título de la actividad es el cuerpo visible.

## Preferencias

Cada dispositivo podrá activar tres categorías independientes: `Cobranzas`, `Seguimientos comerciales` y `Calendario`. Las suscripciones existentes comienzan con seguimientos comerciales habilitados para no perder tareas al desplegar.

## Enlaces

- Cobranzas: `/payments/accounts`
- Recompra y recontactos: `/sales-engine`
- Presupuestos: `/crm/presupuestos`
- Calendario: `/calendar?activity={id}`

## Enfoques considerados

1. **Generador central de eventos diarios (elegido):** concentra destinatarios, fechas, texto y deduplicación sin contaminar el calendario.
2. Convertir toda señal en actividad de calendario: simplifica el transporte, pero duplica datos y llena el calendario con eventos calculados.
3. Corregir sólo cobranzas: resuelve el incidente inmediato, pero deja recompra, presupuestos y recontactos sin un contrato común.

## No objetivos

- No notificar diariamente todas las obligaciones vencidas.
- No enviar la misma tarea a todos los usuarios con permisos generales.
- No alterar el cálculo de deuda, ritmo de compra ni vigencia de presupuestos.

