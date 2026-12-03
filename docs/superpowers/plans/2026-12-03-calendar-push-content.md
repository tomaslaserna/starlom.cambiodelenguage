# Calendar Push Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar el título real de cada actividad en el cuerpo de su notificación push de calendario.

**Architecture:** La consulta de recordatorios incorporará `calendar_activities.title` al modelo de evento. El generador de eventos conservará el título fijo y usará ese valor como cuerpo, sin consultar ni enviar la descripción.

**Tech Stack:** TypeScript, PostgreSQL, Node test runner, Web Push.

**Spec:** `docs/superpowers/specs/2026-12-03-calendar-push-content-design.md`

## Global Constraints

- El título visible debe ser exactamente `Recordatorio de calendario`.
- El cuerpo debe ser el título real de la actividad.
- La descripción extensa no debe formar parte del payload push.
- El enlace directo y el aislamiento por empresa y usuario deben conservarse.

## Review Focus

- Título con caracteres acentuados: debe conservarse sin alteraciones.
- Recordatorio personal: debe seguir llegando al propietario.
- Recordatorio delegado: debe seguir llegando solo al asignado.
- Descripción sensible: no debe aparecer en el evento push.
- Enlace UUID: debe seguir abriendo la actividad exacta.

---

### Task 1: Exponer el asunto real en el evento push

**Files:**
- Modify: `apps/web/src/lib/push-notification-events.ts`
- Test: `apps/web/scripts/calendar-push-events.test.mjs`

**Interfaces:**
- Consumes: fila de `calendar_activities` con `id`, `title`, destinatario y fecha efectiva.
- Produces: `PushEvent` con título fijo, cuerpo igual al título de la actividad y enlace directo.

- [ ] **Step 1: Escribir la prueba fallida**

Agregar un caso con actividad titulada `Saludar a los chicos` y comprobar literalmente que el evento producido tiene `title: "Recordatorio de calendario"`, `body: "Saludar a los chicos"` y el enlace UUID correcto. Incluir una descripción en el fixture y comprobar que no aparece en el evento serializado.

- [ ] **Step 2: Ejecutar la prueba y comprobar RED**

Run: `node --test scripts/calendar-push-events.test.mjs`

Expected: FAIL porque el cuerpo actual es `Tenés un recordatorio para revisar en Starlim.`.

- [ ] **Step 3: Implementar el cambio mínimo**

En `src/lib/push-notification-events.ts`, agregar `title` a `CalendarPushRow`, seleccionarlo desde `calendar_activities` y asignarlo a `PushEvent.body`. No seleccionar ni transportar `description`.

- [ ] **Step 4: Ejecutar pruebas específicas**

Run: `npm run test:push`

Expected: todas las pruebas push pasan.

- [ ] **Step 5: Verificar el proyecto**

Run: `npm run security:scan && npm test && npm run build`

Expected: escaneo aprobado, suite completa sin fallas y compilación de producción exitosa.

- [ ] **Step 6: Publicar**

Commit solo los archivos del cambio y la documentación; enviar el commit a `main` y confirmar que Vercel finaliza el despliegue.
