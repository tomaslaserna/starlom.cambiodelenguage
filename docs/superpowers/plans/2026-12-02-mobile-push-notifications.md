# Mobile Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enviar notificaciones push privadas e idempotentes de cobranzas y calendario a los dispositivos instalados de cada usuario de Starlim.

**Architecture:** La PWA se suscribe mediante el service worker existente y persiste cada dispositivo en PostgreSQL. Un dispatcher protegido, ejecutado cada cinco minutos, resuelve eventos de cobro o calendario, revalida acceso y envía Web Push con VAPID, registrando cada entrega para evitar duplicados.

**Tech Stack:** Next.js 16, React 19, PostgreSQL/Supabase, Web Push/VAPID, Vercel Cron, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-02-mobile-push-notifications-design.md`

## Global Constraints

- Horario de negocio: `America/Argentina/Cordoba`.
- Cobros se despacha a las 09:00; calendario se evalúa cada cinco minutos.
- Ningún payload de pantalla bloqueada contiene cliente, importe ni descripción de tarea.
- Todo envío revalida usuario activo, empresa y permiso vigente.
- Una cuenta admite múltiples dispositivos y cada evento se entrega una sola vez por dispositivo.
- Las claves privadas y el secreto de cron nunca llegan al cliente.

## Review Focus

- Suscripción expirada (HTTP 404/410): eliminarla sin fallar el resto del lote.
- Reintento del cron: no volver a enviar el mismo evento al mismo dispositivo.
- Usuario desactivado o sin `cobranzas.ver`: no enviar cobranzas.
- iPhone no instalado o navegador sin PushManager: explicar el requisito sin romper la campana.
- Zona horaria y cambio de día: resolver 09:00 y vencimientos con hora argentina, no UTC.

---

### Task 1: Persistencia segura e idempotencia

**Files:**
- Create: `supabase/migrations/20261202XXXXXX_mobile_push_subscriptions.sql`
- Create: `apps/web/scripts/push-notifications-migration.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: tablas `push_subscriptions` y `push_notification_deliveries`, aisladas por `empresa_id` y `user_id`, con unicidad por endpoint y por `(subscription_id, event_key)`.

- [ ] Escribir la prueba que exige columnas, claves, índices, RLS/revocación y restricciones de unicidad.
- [ ] Ejecutar `node --test scripts/push-notifications-migration.test.mjs` desde `apps/web`; debe fallar porque la migración no existe.
- [ ] Crear la migración mediante `supabase migration new mobile_push_subscriptions` y completar el SQL mínimo.
- [ ] Repetir la prueba y confirmar PASS.
- [ ] Confirmar con la documentación vigente de Supabase que la estrategia no expone las tablas al Data API.
- [ ] Commit: `feat: add secure push subscription storage`.

### Task 2: Dominio y API de suscripciones

**Files:**
- Create: `apps/web/src/lib/push-notifications.ts`
- Create: `apps/web/src/app/api/push/subscriptions/route.ts`
- Create: `apps/web/scripts/push-subscriptions.test.mjs`
- Modify: `apps/web/package.json`
- Modify: `apps/web/scripts/check-env.mjs`

**Interfaces:**
- Produces: `savePushSubscription(session, input)`, `updatePushPreferences(session, input)`, `deletePushSubscription(session, endpoint)` y `getPublicVapidKey()`.
- Endpoint: `GET/POST/PATCH/DELETE /api/push/subscriptions`, siempre autenticado.

- [ ] Escribir pruebas de validación de endpoint/claves, aislamiento por usuario, múltiples dispositivos y secreto ausente del cliente.
- [ ] Ejecutarlas y verificar el fallo esperado por módulos ausentes.
- [ ] Instalar una versión fijada de `web-push` y sus tipos; conservar lockfile.
- [ ] Implementar dominio y rutas con consultas parametrizadas y sesión obligatoria.
- [ ] Ejecutar pruebas y confirmar PASS.
- [ ] Commit: `feat: add authenticated push subscriptions`.

### Task 3: Activación en la PWA y recepción

**Files:**
- Create: `apps/web/src/components/push-notification-settings.tsx`
- Create: `apps/web/scripts/push-notifications-ui.test.mjs`
- Modify: `apps/web/src/components/notification-bell.tsx`
- Modify: `apps/web/public/sw.js`

**Interfaces:**
- Consumes: API de Task 2 y clave VAPID pública.
- Produces: control `Activar notificaciones`, preferencias de Cobros/Calendario y handlers `push`/`notificationclick` del service worker.

- [ ] Escribir pruebas para navegadores compatibles, permiso denegado, iPhone no instalado, payload genérico y navegación limitada a rutas internas permitidas.
- [ ] Ejecutarlas y verificar que fallen por la interfaz y handlers ausentes.
- [ ] Implementar el control accesible dentro de la campana y la conversión segura de clave VAPID.
- [ ] Implementar `push` y `notificationclick`; reutilizar una ventana abierta o abrir Starlim.
- [ ] Ejecutar pruebas y confirmar PASS.
- [ ] Commit: `feat: enable mobile push notifications`.

### Task 4: Eventos de cobranzas y calendario

**Files:**
- Create: `apps/web/src/lib/push-notification-events.ts`
- Create: `apps/web/scripts/push-notification-events.test.mjs`

**Interfaces:**
- Produces: `listDuePushEvents(now): Promise<PushEvent[]>`, con `eventKey`, `companyId`, `userId`, `category`, `title`, `body`, `href`.

- [ ] Escribir pruebas de 09:00 argentina, vencidos recientes, tarea en ventana de cinco minutos, recurrencia/reintento y autorización vigente.
- [ ] Ejecutarlas y verificar el fallo esperado.
- [ ] Implementar consultas parametrizadas y payloads sin datos sensibles.
- [ ] Ejecutar pruebas y confirmar PASS.
- [ ] Commit: `feat: resolve collection and calendar push events`.

### Task 5: Dispatcher, cron y limpieza

**Files:**
- Create: `apps/web/src/lib/push-notification-dispatcher.ts`
- Create: `apps/web/src/app/api/cron/push-notifications/route.ts`
- Create: `apps/web/scripts/push-notification-dispatcher.test.mjs`
- Modify: `vercel.json`

**Interfaces:**
- Consumes: `listDuePushEvents`, suscripciones activas y `web-push`.
- Produces: `dispatchDuePushNotifications(now)` y cron protegido por `CRON_SECRET` cada cinco minutos.

- [ ] Escribir pruebas de envío, idempotencia, continuidad por error individual, borrado 404/410 y rechazo de cron sin secreto.
- [ ] Ejecutarlas y verificar el fallo esperado.
- [ ] Implementar reserva idempotente, envío y limpieza de endpoints expirados.
- [ ] Agregar `*/5 * * * *` a `vercel.json` sin alterar los crons existentes.
- [ ] Ejecutar pruebas y confirmar PASS.
- [ ] Commit: `feat: dispatch scheduled push notifications`.

### Task 6: Configuración y verificación integral

**Files:**
- Modify: `.env.example` o archivo de ejemplo equivalente
- Modify: `apps/web/scripts/pwa-contract.test.mjs`
- Modify: `apps/web/scripts/notifications-wiring.test.mjs`

**Interfaces:**
- Consumes: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`.

- [ ] Generar claves VAPID y configurar secretos de producción sin imprimir la clave privada.
- [ ] Aplicar la migración y ejecutar una consulta de verificación de restricciones y tablas.
- [ ] Ejecutar pruebas específicas; después `npm test`, lint y build completo.
- [ ] Probar activación, recepción, toque y baja en un dispositivo compatible.
- [ ] Publicar y comprobar rutas PWA, estado del despliegue y ausencia de errores de producción.
- [ ] Commit: `chore: verify push notification delivery`.

