# LA TIRRA desde Atajos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dictar o compartir una foto y confirmar una observación de cliente dentro de Atajos, sin abrir la web en el uso diario.

**Architecture:** API de dispositivo con permisos limitados y revocación. Reutilizar extracción de captura y anexado transaccional; separar preparación de confirmación con borrador firmado y vinculado al dispositivo.

**Tech Stack:** Next.js existente, PostgreSQL, Node crypto, AI SDK existente, Atajos de iOS.

**Spec:** ../specs/2026-12-04-tirra-shortcuts-design.md

## Global Constraints
- Piloto personal; credencial de 30 días y borrador de 10 minutos.
- Revalidar permisos, cartera, empresa y usuario en servidor; no entregar credenciales generales del ERP.
- Ninguna escritura comercial antes de confirmación; no duplicar La Cascada.
- Sin internet no confirmar éxito ni enviar automáticamente más tarde.
- Instalación y Siri requieren validación física en iPhone; no declararlos probados desde Windows.

## Review Focus
- Cliente homónimo: selección explícita, nunca el primero por orden.
- Reintento luego de timeout: una sola observación y una sola auditoría.
- Revocación o baja del usuario: bloquear preparación y confirmación inmediatamente.
- Borrador editado o transferido a otro dispositivo: rechazar.
- Atajo compartido: distribuir plantilla sin la credencial personal.

### 1. Vinculación de dispositivo
Files: nueva migración con tabla privada de dispositivos; `src/lib/tirra-shortcuts-auth.ts`; `src/app/api/tirra/shortcuts/devices/route.ts`; gestión desde página autenticada del piloto.
- [ ] Pruebas de emisión personal, almacenamiento hash, expiración, revocación y baja de usuario/empresa.
- [ ] Implementar emisión y revocación autenticadas. Token Bearer solo para nuevas rutas acotadas; mantener CSRF en rutas de navegador.
- [ ] Probar con PGlite y rutas; no emitir credencial real por herramientas o logs.

### 2. Preparar y confirmar
Files: extraer lectura reutilizable desde `src/app/api/tirra/capture/preview/route.ts` a `src/lib/tirra-capture-preview.ts`; nuevas rutas `src/app/api/tirra/shortcuts/prepare/route.ts` y `confirm/route.ts`; `src/lib/tirra-shortcuts-draft.ts`; ajuste exacto en `src/proxy.ts`.
Interfaces: preparar acepta texto o imagen y devuelve candidatos, nota, advertencias y borrador firmado por candidato. Confirmar acepta borrador y decisión literal confirm. Conservar `appendCapturedNote` como única escritura de notas.
- [ ] Pruebas de cliente homónimo, sin coincidencia, imagen inválida, cancelación sin escritura, borrador modificado/vencido/otro dispositivo y reintento tras timeout.
- [ ] Implementar lectura temporal y firma HMAC con separación de propósito; no incluir secretos en URL ni respuesta de errores.
- [ ] Revalidar permisos al confirmar, reutilizar idempotencia/auditoría y limitar tráfico por dispositivo antes de invocar IA.
- [ ] Ejecutar suites nuevas y existentes, lint y build. Revisar antes de publicar.

### 3. Configuración guiada y prueba física
Files: `docs/operations/tirra-iphone-shortcuts.md` y plantillas sin credenciales si se pueden firmar/importar con herramientas Apple disponibles.
- [ ] Confirmar versión de iOS y preparar acciones exactas: Dictar texto, Obtener contenido de URL, diccionarios, selección de cliente y confirmación.
- [ ] Vincular personalmente el iPhone una vez; no pedir contraseña ni credencial por chat.
- [ ] Probar primero dictado sin guardar, luego una nota real y un reintento. Verificar ficha y auditoría.
- [ ] Agregar foto desde Compartir y probar manuscrito; cancelar y cliente ambiguo no deben escribir.
- [ ] Probar Siri desbloqueado/bloqueado. Mantener doble toque apagado hasta completar el piloto.

Estado: implementación y revisión de servidor preparadas. Guía de instalación manual en docs/operations/tirra-iphone-shortcuts.md. No se emitieron credenciales reales. La publicación y la validación física deben registrarse por separado; instalar un atajo no se declara realizado desde Windows.
