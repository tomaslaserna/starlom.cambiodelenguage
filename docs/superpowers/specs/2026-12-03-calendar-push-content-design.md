# Contenido del recordatorio push

## Intención

La notificación del calendario debe permitir entender el recordatorio desde la pantalla bloqueada, sin obligar a abrir Starlim.

## Diseño aprobado

- Mantener `Recordatorio de calendario` como título de la notificación.
- Mostrar el título real de la actividad como cuerpo, por ejemplo `Saludar a los chicos`.
- Mantener el enlace directo a la actividad correspondiente.
- No incluir la descripción extensa ni otros datos del recordatorio en la pantalla bloqueada.

## Enfoques considerados

- **Título fijo + asunto real como cuerpo (elegido):** es claro, consistente y limita la exposición de datos.
- Asunto real como título: da más protagonismo al contenido, pero pierde la identificación uniforme del calendario.
- Asunto y descripción: aporta más contexto, pero expone demasiado contenido en la pantalla bloqueada.

## Alcance

Solo cambia el contenido visible de las notificaciones push de calendario. No cambia horarios, destinatarios, permisos, enlaces ni notificaciones de cobranzas.
