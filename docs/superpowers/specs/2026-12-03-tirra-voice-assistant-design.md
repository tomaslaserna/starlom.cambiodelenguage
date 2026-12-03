# Botón flotante de voz y chat de LA TIRRA

## Intención

Convertir LA TIRRA en un asistente disponible desde cualquier pantalla del ERP, tanto en escritorio como en la aplicación móvil/PWA. El operador debe poder hablarle sin abandonar su tarea actual, recibir respuestas dentro de un chat emergente y encomendar acciones simples con una confirmación previa que evite cargas equivocadas.

## Objetivos

- Mostrar un botón flotante reconocible de LA TIRRA en todas las páginas internas renderizadas por `ModulePage`.
- Permitir su uso a todos los usuarios internos autenticados, aunque no tengan el permiso histórico `crm.ver`.
- Permitir grabar, detener y cancelar audio desde navegadores de escritorio y móviles compatibles.
- Transcribir el audio en el servidor, mostrar el texto entendido y permitir corregirlo antes de enviarlo.
- Reutilizar la conversación, memoria, permisos y respuestas del chat existente de LA TIRRA.
- Responder consultas de solo lectura sin pasos artificiales.
- Permitir en la primera versión dos acciones mutables: crear recordatorios y cargar prospectos.
- Exigir confirmación humana explícita antes de escribir datos.
- Registrar usuario, empresa, acción, parámetros confirmados, fecha y resultado para auditoría.
- Mantener visible la pantalla de trabajo debajo del panel y devolver enlaces directos a lo creado.

## No objetivos de la primera versión

- No registrar pagos, pedidos, movimientos de stock, precios ni comprobantes fiscales por voz.
- No ejecutar acciones mutables automáticamente al terminar una grabación.
- No guardar el archivo de audio después de obtener la transcripción.
- No responder por voz ni reproducir audio generado; la respuesta será escrita.
- No reemplazar la pantalla completa actual de LA TIRRA.
- No ofrecer escucha continua ni activación por palabra clave.

## Antiobjetivos

- Una transcripción dudosa nunca debe convertirse directamente en un dato comercial.
- Una orden sin nombre de prospecto, fecha válida u otro dato obligatorio no debe inventar valores.
- Un usuario no debe poder ejecutar por voz una acción que no podría ejecutar desde el ERP.
- El botón no debe tapar la navegación móvil, los botones principales ni otros diálogos.
- Dos confirmaciones o reintentos no deben duplicar una misma acción.

## Enfoques considerados

### 1. Asistente con confirmación inteligente — seleccionado

El audio se transcribe y se envía al mismo agente de LA TIRRA. Las consultas reciben respuesta directa. Cuando el agente propone una escritura, el chat muestra una tarjeta estructurada y exige confirmación. Es el mejor equilibrio entre velocidad, comprensión natural y control humano.

### 2. Ejecución automática

Reduce un toque, pero una mala transcripción, un nombre ambiguo o una fecha mal interpretada podría crear información incorrecta. Se descarta por el costo operativo de esos errores.

### 3. Solo dictado

Usa el micrófono únicamente para convertir voz a texto. Es simple y seguro, pero no cumple el objetivo de encomendar tareas a LA TIRRA.

## Experiencia de uso

### Botón flotante

- Escritorio: botón circular fijo en el ángulo inferior derecho, por encima del contenido y separado del borde. Muestra el isotipo/identidad de LA TIRRA y un micrófono. Al pasar el cursor: `Hablar con LA TIRRA`.
- Móvil/PWA: botón fijo por encima de la barra de navegación inferior y de `safe-area-inset-bottom`.
- No se muestra en login, tienda pública, portal de clientes ni otras páginas externas al `ModulePage`.
- En la página completa de LA TIRRA puede abrir el mismo panel, pero no duplica una segunda conversación independiente.

### Estados

1. **Cerrado:** solo se ve el botón.
2. **Listo:** panel lateral en escritorio y hoja inferior en móvil, con historial reciente, campo de texto y botón de grabación.
3. **Grabando:** indicador rojo, duración, animación accesible y botones `Detener` y `Cancelar`.
4. **Transcribiendo:** progreso bloqueante dentro del compositor; el resto del ERP sigue visible.
5. **Revisar texto:** muestra la transcripción editable con `Enviar a LA TIRRA` y `Volver a grabar`.
6. **Consultando:** reutiliza el streaming y estados de herramientas del chat actual.
7. **Confirmación:** para escrituras muestra una tarjeta con tipo, datos, advertencias y botones `Confirmar` y `Cancelar`.
8. **Resultado:** informa éxito o error y ofrece un enlace directo al recordatorio o prospecto creado.

El panel conserva la conversación existente por usuario. Cerrar el panel no borra el historial. `Escape` cierra si no hay grabación ni confirmación pendiente; si hay una, primero pide cancelarla.

## Grabación y transcripción

- El cliente usa `navigator.mediaDevices.getUserMedia` y `MediaRecorder`.
- El servidor acepta los formatos realmente producidos por el navegador (`webm`, `ogg` o `mp4`) y valida tipo, tamaño y duración.
- Límite inicial: 90 segundos y 12 MB por grabación.
- La transcripción se realiza con el soporte de transcription models del AI SDK y AI Gateway ya configurado en Vercel; el modelo queda configurable por `SUPERVISOR_TRANSCRIPTION_MODEL`.
- Se solicita idioma español y se añade un contexto breve con vocabulario Starlim para mejorar nombres frecuentes, sin forzar una transcripción inventada.
- El audio se mantiene solo en memoria durante la petición y no se persiste en base de datos ni Storage.
- Si el navegador no ofrece grabación, el panel mantiene el chat escrito y explica que el micrófono no está disponible.
- Si el permiso es rechazado, ofrece reintentar y explica cómo habilitarlo sin bloquear el chat escrito.

## Chat y agente

- Se extrae la interfaz compartida del chat actual para que el panel flotante y la pantalla completa consuman la misma API y memoria.
- El agente mantiene todas las herramientas de lectura existentes.
- Se agregan herramientas estructuradas para **proponer** acciones, no para ejecutarlas directamente.
- Las propuestas se representan como partes tipadas de UI y permanecen pendientes hasta recibir una confirmación firmada por el servidor.
- El agente debe pedir una aclaración si el destinatario, fecha o identidad son ambiguos.
- El panel puede recibir texto escrito además de audio.

## Acciones de la primera versión

### Crear recordatorio

- Campos: descripción, fecha, hora opcional, responsable, cliente/prospecto relacionado opcional y recurrencia opcional si el sistema actual la admite.
- Reutiliza la misma lógica y validaciones del calendario operativo; no duplica reglas de fechas.
- La vista previa muestra fecha y hora en zona `America/Buenos_Aires` y el responsable resuelto.
- Si la fecha natural es ambigua, LA TIRRA pregunta antes de proponer.
- Requiere el permiso equivalente al calendario/tareas para el usuario actual.

### Cargar prospecto

- Se crea en `crm_leads`, para que aparezca en CRM/Motor de ventas y no como cliente confirmado.
- Nombre es obligatorio. Teléfono, email, localidad, rubro, origen, observaciones y próximo contacto se completan solo si fueron expresados o confirmados.
- El vendedor asignado es el usuario actual, siguiendo `createLead`.
- Antes de confirmar, el servidor busca coincidencias razonables por nombre, teléfono y email y muestra advertencias de posible duplicado; nunca fusiona automáticamente.
- Requiere el mismo permiso que la carga manual de prospectos.

## Seguridad, permisos e idempotencia

- Toda ruta exige sesión interna y contexto de empresa.
- La consulta y la transcripción están disponibles para todo usuario interno autenticado mediante un permiso/capacidad propia de LA TIRRA, sin depender de `crm.ver`.
- La propuesta no concede permisos: el endpoint de confirmación vuelve a comprobar el permiso específico justo antes de escribir.
- Cada propuesta tiene un ID aleatorio, payload validado, usuario, empresa, vencimiento corto y estado `pending|confirmed|cancelled|expired|failed`.
- Confirmar dos veces el mismo ID devuelve el resultado original y no repite la escritura.
- El servidor nunca acepta que el cliente cambie libremente el payload confirmado; editar genera una propuesta nueva.
- La auditoría guarda transcripción enviada, acción estructurada, actor, timestamps y resultado. No guarda el binario de audio.
- Las propuestas, transcripciones y resultados de auditoría se conservan 90 días y luego se purgan; el plazo es independiente de la memoria conversacional de 48 horas.
- Las herramientas de escritura se limitan explícitamente a recordatorios y prospectos.

## Datos y persistencia

Se agrega una tabla tenant-scoped para propuestas/auditoría de LA TIRRA con:

- `id`, `empresa_id`, `user_id`, `action_type`, `status`;
- `transcript`, `payload`, `result`, `error_message`;
- `created_at`, `expires_at`, `confirmed_at`, `cancelled_at`.

Debe incluir índices por empresa/usuario/estado y una restricción que impida más de una confirmación efectiva. El historial conversacional existente continúa siendo la fuente del chat.

## Arquitectura propuesta

- `ModulePage` monta un único componente cliente global del asistente.
- Un componente de lanzador controla posición, apertura y accesibilidad.
- Un componente de panel reutiliza/renderiza mensajes y compositor compartidos con `SupervisorChat`.
- Un hook aislado controla `MediaRecorder`, temporizador, limpieza de streams y selección de MIME.
- Un endpoint de transcripción recibe multipart, valida y llama `transcribe` del AI SDK.
- La API de chat continúa transmitiendo respuestas; nuevas herramientas devuelven propuestas tipadas.
- Un endpoint de acciones confirma o cancela propuestas y delega en los servicios existentes (`createTask`/calendario y `createLead`).
- La lógica de negocio permanece en servicios de servidor; los componentes no escriben directamente.

## Manejo de errores

- Sin micrófono/permisos: chat escrito disponible.
- Audio vacío, demasiado largo o formato inválido: mensaje accionable y posibilidad de volver a grabar.
- Fallo de transcripción: conservar el panel abierto; permitir reintentar o escribir.
- IA no configurada: explicar indisponibilidad sin ocultar el resto del ERP.
- Propuesta vencida: regenerarla desde el mensaje original; no ejecutar.
- Falta de permisos al confirmar: no escribir y mostrar el permiso faltante.
- Posible duplicado de prospecto: mostrar coincidencias y exigir decisión explícita antes de crear uno nuevo.
- Pérdida de conexión: no marcar como ejecutada; al reconectar consultar el estado de la propuesta por ID.

## Accesibilidad y diseño adaptable

- Botones con nombres accesibles, foco atrapado en el panel, cierre por teclado y anuncios `aria-live` para grabación/transcripción.
- El color no es la única señal de grabación o error.
- Controles táctiles de al menos 44 px.
- La hoja móvil respeta teclado virtual y áreas seguras; el historial se desplaza sin mover la página inferior.
- La animación respeta `prefers-reduced-motion`.

## Validación

- Pruebas unitarias del estado de grabación, límites, normalización de MIME y limpieza del micrófono.
- Pruebas del contrato de transcripción y sus errores.
- Pruebas de propuestas: permisos, expiración, payload inmutable, cancelación e idempotencia.
- Pruebas de integración para crear exactamente un recordatorio y un prospecto.
- Pruebas de posible duplicado de prospecto.
- Pruebas UI para presencia global, posición móvil, revisión de transcripción y confirmación.
- Compilación completa, suite existente y recorrido manual en Chrome escritorio y PWA móvil.

## Decisiones dejadas al constructor

- El modelo concreto de transcripción compatible con AI Gateway, siempre configurable y con costo razonable.
- La forma visual exacta del isotipo, reutilizando componentes/iconos existentes y sin introducir una segunda marca incompatible.
- La separación final de componentes al extraer el chat, preservando el comportamiento actual.
