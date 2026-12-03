# LA TIRRA — asistente flotante de voz

## Alcance

LA TIRRA está disponible para todos los usuarios internos autenticados en las pantallas del ERP. Permite consultar información por texto o audio y preparar dos acciones: crear un recordatorio y crear un prospecto. Ninguna propuesta modifica datos hasta que el operador la confirma en la tarjeta visible del chat.

El audio se procesa en memoria, se descarta al terminar la transcripción y no se guarda en Storage ni en la base de datos. El texto transcripto queda editable antes de enviarse al chat.

## Configuración

- `SUPERVISOR_AI_ENABLED=true` habilita LA TIRRA.
- `AI_GATEWAY_API_KEY` autentica AI Gateway fuera de Vercel; Vercel puede usar OIDC.
- `SUPERVISOR_AI_MODEL` selecciona el modelo del chat.
- `SUPERVISOR_TRANSCRIPTION_MODEL` selecciona el modelo de transcripción. Por defecto: `openai/gpt-4o-mini-transcribe`.

El micrófono requiere HTTPS en producción (o `localhost` en desarrollo) y permiso del navegador. Si el permiso se rechaza o el formato no es compatible, el chat escrito sigue disponible.

## Límites y seguridad

- Audio: máximo 90 segundos y 12 MB; WebM preferido, con Ogg y MP4 como alternativas.
- Propuestas: vencen a los 15 minutos y se conservan 90 días para auditoría.
- Las propuestas y el historial están aislados por empresa y usuario.
- La confirmación es idempotente: repetirla no crea una segunda tarea o prospecto.
- Cualquier usuario interno puede confirmar un recordatorio.
- Crear un prospecto vuelve a comprobar el permiso de CRM en el momento de confirmar.
- Teléfono, email y nombre normalizados se revisan antes de crear un prospecto; un posible duplicado exige una segunda confirmación explícita.

## Operación y diagnóstico

1. Abrir el botón flotante con micrófono.
2. Grabar o escribir la solicitud.
3. Revisar y editar la transcripción.
4. Enviar al chat.
5. Si LA TIRRA prepara una acción, revisar sus datos y pulsar `Confirmar` o `Cancelar`.

Ante una respuesta incierta de red, la interfaz consulta nuevamente la propuesta para recuperar el resultado confirmado. El historial del chat se conserva 48 horas.

## Deshabilitar o revertir

Para deshabilitar el asistente completo, usar `SUPERVISOR_AI_ENABLED=false`. Para retirar solo la voz manteniendo el chat, revertir el montaje de `TirraFloatingAssistant` o bloquear `/api/supervisor-lab/transcribe`; el campo de texto no depende del micrófono.

La migración `20261203140000_tirra_action_proposals.sql` debe aplicarse antes de habilitar acciones. Si se revierte la funcionalidad, conservar la tabla durante el período de auditoría antes de eliminarla.

