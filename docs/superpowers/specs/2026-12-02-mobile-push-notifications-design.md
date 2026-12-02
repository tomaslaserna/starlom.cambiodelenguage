# Notificaciones push móviles — Diseño

## Intención

Convertir la PWA instalada de Starlim en una herramienta activa de trabajo: avisar a cada operador sobre cobranzas y recordatorios del calendario aun cuando la aplicación esté cerrada.

## Objetivos

- Web Push propio, sin OneSignal ni Firebase.
- Activación voluntaria por usuario y dispositivo desde la campana existente.
- Preferencias independientes para `Cobros` y `Calendario`.
- Cobros: resumen diario a las 09:00 de Argentina de vencimientos del día y saldos recién vencidos.
- Calendario: aviso en el horario programado, con una tolerancia máxima de cinco minutos.
- Al tocar el aviso, abrir `/payments/accounts` o `/calendar`.
- Admitir varios celulares o navegadores por usuario.
- Revalidar usuario, empresa y permisos antes de enviar.
- Eliminar automáticamente suscripciones expiradas.

## Privacidad y seguridad

- La notificación visible en la pantalla bloqueada no incluye clientes, importes ni descripciones de tareas.
- Las claves privadas VAPID y el secreto del programador sólo existen en servidor.
- Las altas, bajas y cambios de preferencias requieren una sesión válida y sólo afectan las suscripciones del usuario actual.
- Las tablas quedan aisladas por empresa y usuario; no se exponen directamente al navegador.
- Los envíos son idempotentes para impedir duplicados aunque el programador reintente.

## Arquitectura elegida

El navegador registra una suscripción Web Push mediante el service worker actual y la envía a una API autenticada. PostgreSQL conserva la suscripción, sus preferencias y un registro único de cada aviso enviado. Un endpoint protegido de cron se ejecuta cada cinco minutos: a las 09:00 genera el resumen de cobranzas y durante todo el día toma los recordatorios cuyo horario acaba de cumplirse. Antes de cada envío comprueba que el usuario continúe activo y autorizado.

El centro de notificaciones actual seguirá siendo la fuente visual dentro del ERP; Push sólo despierta al usuario y lo lleva a la pantalla correcta.

## Alternativas descartadas

- OneSignal/Firebase: menor control y dependencia externa innecesaria para dos categorías operativas.
- Polling con la app abierta: no notifica cuando Starlim está cerrado.

## Límites

- Primera versión: únicamente cobros y calendario.
- No incluye campañas comerciales, mensajes masivos ni notificaciones para clientes.
- El sistema operativo puede demorar o agrupar avisos; Starlim garantiza el despacho en la ventana configurada.

