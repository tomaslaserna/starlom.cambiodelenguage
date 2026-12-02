# Base de prospectos compartida — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** incorporar al Motor de ventas una base compartida de prospectos, importar sin duplicados el Excel y el chat adjuntos, y sumar automáticamente clientes sin compras o con más de 90 días sin comprar.

**Architecture:** una consulta comercial reúne clientes, leads, presupuestos y contactos de tienda; un módulo de dominio normaliza y fusiona las identidades sin alterar las fichas maestras. Los prospectos externos se guardan como leads compartidos con claves de origen idempotentes. Dos tablas auditables conservan las rondas y contactos compartidos, y una tercera conserva observaciones/exclusiones por identidad.

**Tech Stack:** Next.js/React/TypeScript, PostgreSQL 17 en Supabase, RLS por `empresa_id`, `node:test`, Python/openpyxl solo para extraer la fuente XLSX.

**Spec:** `docs/superpowers/specs/2026-12-02-base-prospectos.md`

## Global Constraints

- La ronda es única y compartida por empresa.
- Cada contacto registra operador, fecha y hora.
- Solo cuentan compras entregadas; borradores y anulaciones no excluyen prospectos.
- `Eliminar` excluye con auditoría y nunca borra clientes, leads, ventas o presupuestos.
- La deduplicación prioriza identificadores vinculados, teléfono, correo y por último nombre más ubicación; nombres genéricos no se fusionan por sí solos.
- Toda consulta y escritura queda limitada por `empresa_id`.
- La importación es idempotente mediante `source_key`; ejecutar dos veces no duplica filas.

## Review Focus

- Teléfonos argentinos escritos con `0`, `15`, `54` o `549` deben converger en la misma identidad.
- Dos sucursales con igual nombre y distinta dirección deben permanecer separadas salvo que compartan teléfono o correo.
- Un cliente con compra entregada hace 90 días exactos queda fuera; con más de 90 días entra.
- Dos vendedores marcando simultáneamente el último pendiente no pueden crear dos rondas nuevas.
- Un prospecto excluido como rechazo no reaparece; uno marcado `ya compra` puede regresar después de una compra posterior y 90 días sin nuevas compras.

---

### Task 1: Dominio de normalización y deduplicación

**Files:**
- Create: `apps/web/src/lib/prospect-base-domain.ts`
- Test: `apps/web/scripts/prospect-base-domain.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces `normalizeProspectPhone`, `normalizeProspectText`, `buildProspectSourceKey`, `mergeProspectCandidates`, `isInactiveProspect`.

- [ ] Escribir pruebas fallidas para formatos telefónicos, nombres con acentos, sucursales homónimas, fusión por teléfono/correo y corte exacto de 90 días.
- [ ] Ejecutar la prueba y verificar el fallo por API inexistente.
- [ ] Implementar las funciones mínimas y volver a ejecutar hasta verde.
- [ ] Registrar la prueba en `npm test` y confirmar que el conjunto relevante continúa verde.

### Task 2: Persistencia de rondas, contactos y estado

**Files:**
- Create: `supabase/migrations/<generated>_shared_prospect_base.sql`
- Create: `apps/web/scripts/prospect-base-schema.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Extiende `crm_leads` con dirección, web, clave de origen y carga útil de fuente.
- Crea `crm_prospect_rounds`, `crm_prospect_contacts` y `crm_prospect_states` con RLS de empresa, grants exclusivos para `starlim_app`, índices y restricciones de unicidad.

- [ ] Escribir pruebas fallidas sobre las restricciones, RLS, claves únicas y auditoría requerida.
- [ ] Generar el nombre de migración con Supabase CLI y escribir el SQL mínimo.
- [ ] Verificar SQL localmente y aplicar la migración al proyecto correcto mediante Supabase.
- [ ] Consultar el esquema aplicado, ejecutar advisors y comprobar aislamiento por empresa.

### Task 3: Consulta unificada y operaciones compartidas

**Files:**
- Create: `apps/web/src/lib/prospect-base.ts`
- Create: `apps/web/scripts/prospect-base-query.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces `getSharedProspectBase(session)`, `markProspectContacted(session,key)`, `updateProspectNotes(session,key,notes)`, `excludeProspect(session,key,reason,notes)`.

- [ ] Escribir pruebas fallidas para las cuatro fuentes, corte de compras entregadas, presupuestos agregados, contactos compartidos y exclusiones.
- [ ] Implementar la consulta con filtros de empresa y fusionar candidatos mediante Task 1.
- [ ] Implementar el contacto transaccional: insertar auditoría, cerrar la ronda si no quedan pendientes y abrir exactamente una nueva.
- [ ] Implementar observaciones y exclusión restaurable sin borrar la entidad comercial.
- [ ] Ejecutar las pruebas específicas y el conjunto completo.

### Task 4: Interfaz en Motor de ventas

**Files:**
- Create: `apps/web/src/app/sales-engine/prospect-base.tsx`
- Modify: `apps/web/src/app/sales-engine/page.tsx`
- Modify: `apps/web/src/app/sales-engine/actions.ts`
- Create: `apps/web/scripts/prospect-base-ui.test.mjs`

**Interfaces:**
- Agrega `Base prospectos` junto a `Presupuestos` y conserva las tres pestañas de misiones existentes.

- [ ] Escribir pruebas fallidas para acceso, campos visibles, WhatsApp, filtros, observaciones, contacto y exclusión.
- [ ] Implementar la vista compartida con pendientes primero y contactados al final.
- [ ] Mostrar vendedor y hora del contacto; usar acciones de servidor con revalidación.
- [ ] Verificar accesibilidad, estados vacíos, responsive y navegación del Motor de ventas.

### Task 5: Importación idempotente de las fuentes adjuntas

**Files:**
- Create: `apps/web/scripts/import-prospect-sources.mjs`
- Create: `apps/web/scripts/import-prospect-sources.test.mjs`
- Create: `output/prospect-import/summary.json`

**Interfaces:**
- Consumes el XLSX y el ZIP/chat entregados por el usuario.
- Produces lotes normalizados para `crm_leads` con `source_key`, rubro, dirección, web, teléfono, correo, localidad, notas y trazabilidad.

- [ ] Escribir pruebas fallidas con duplicados del chat, teléfonos equivalentes, filas sin contacto y sucursales homónimas.
- [ ] Extraer las cuatro hojas y los VCARD sin modificar las fuentes.
- [ ] Cruzar primero entre fuentes y luego con clientes, leads y presupuestos existentes.
- [ ] Generar el resumen previo: recibidos, fusionados, nuevos, sin contacto y rechazados.
- [ ] Importar por lotes usando `ON CONFLICT (empresa_id, source_key) DO UPDATE` y repetir en modo simulación para demostrar idempotencia.
- [ ] Verificar conteos y muestras contra el resumen guardado.

### Task 6: Verificación integral

**Files:**
- Modify only if a verified defect is found in files from Tasks 1–5.

- [ ] Ejecutar pruebas específicas, `npm test`, TypeScript, lint y build.
- [ ] Probar en localhost búsqueda, filtros, WhatsApp, observaciones, contacto compartido, movimiento al final y reinicio de ronda.
- [ ] Confirmar en base de datos que no hay `source_key` ni teléfonos normalizados duplicados importados.
- [ ] Revisar el diff, preservar archivos ajenos y dejar el resultado listo para revisión sin publicar.

