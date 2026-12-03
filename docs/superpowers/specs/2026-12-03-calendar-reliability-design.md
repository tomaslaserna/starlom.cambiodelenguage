# Confiabilidad y eficiencia del calendario — Diseño

## Objetivo

Convertir el calendario operativo en una herramienta diaria confiable: crear, encontrar, reprogramar y cerrar actividades debe ser rápido en web y móvil, sin perder recordatorios, recurrencias ni contexto comercial.

## Alcance aprobado

La mejora prioriza confiabilidad antes que rediseño visual. Se corrigen primero las fallas que pueden guardar información incorrecta, dejar pantallas desactualizadas u omitir avisos. Luego se simplifican navegación y acciones sin cambiar la identidad visual del ERP.

## 1. Captura y edición

- `+ Agendar` siempre permite elegir cualquier usuario activo y buscar cualquier cliente o prospecto, aunque el texto inicial no los mencione.
- La interpretación rápida conserva candidatos sugeridos, pero nunca bloquea el formulario sin una salida visible.
- Los avisos de validación desaparecen cuando el usuario corrige el dato.
- La recurrencia elegida manualmente prevalece sobre la propuesta automática.
- Cerrar con `Escape`, fondo o botón descarta el borrador de forma consistente.
- Al guardar desde Calendario, la nueva actividad aparece sin recargar la página.
- Todas las actividades abiertas pueden editarse desde un panel propio, sin `window.prompt`.

## 2. Navegación y lectura

- Hoy muestra la fecha actual, pendientes del día y una señal visible de vencidos.
- Próximos permite navegar por agenda, semanas y meses anteriores o posteriores.
- El mes siempre renderiza seis semanas (42 días), evitando días faltantes.
- Semana y Mes permiten abrir una actividad existente; tocar un espacio vacío crea una nueva con fecha precargada.
- Equipo incorpora filtros por responsable, estado, tipo, prioridad y texto.
- Las tarjetas muestran tipo operativo, responsable, creador y entidad relacionada cuando existan.
- Historial muestra el resultado de cierre o el motivo de cancelación.

## 3. Acciones y permisos

- Completar, esperar, posponer, reprogramar, editar, reasignar y cancelar usan paneles o menús del ERP.
- Posponer ofrece 15 minutos, 1 hora, mañana y fecha personalizada.
- Una acción que mueve la actividad fuera de la vista actual la quita inmediatamente de esa vista.
- La interfaz muestra sólo acciones autorizadas: el creador no administrador puede reasignar; el responsable no creador no recibe una acción de cancelación que el servidor rechazará.
- Los conflictos de versión refrescan la misma consulta —incluidos filtros, período y límite— sin cambiar silenciosamente la vista.

## 4. Recurrencias

- Se soportan diaria, semanal y mensual con intervalo, día y hora explícitos.
- El lenguaje rápido reconoce hoy, mañana, pasado mañana, día de semana, fecha numérica, `en una hora`, `en N minutos`, diaria, semanal y mensual.
- La próxima ocurrencia se calcula en la zona `America/Argentina/Cordoba`.
- Los días 29, 30 y 31 se ajustan al último día válido del mes sin saltar meses ni derivar progresivamente.
- Completar una recurrencia crea una sola próxima ocurrencia y registra su evento de auditoría.

## 5. Notificaciones

- El cron continúa cada cinco minutos, pero la búsqueda recupera avisos recientes no entregados para tolerar demoras del programador o de la API.
- La idempotencia por actividad, ocurrencia y dispositivo evita duplicados.
- Calendario muestra si el dispositivo no tiene avisos activados y ofrece el acceso a la configuración.
- La notificación conserva el título real, abre la actividad exacta y nunca se envía para actividades cerradas.

## 6. Estados vacíos, errores y accesibilidad

- Ninguna validación inválida falla en silencio.
- Los paneles controlan foco, cierran con `Escape`, restauran el foco de origen y tienen etiquetas accesibles.
- Los controles principales tienen objetivos táctiles adecuados y no dependen de hover.
- Los estados de guardado, éxito, conflicto y error se anuncian sin desplazar o recortar la página.

## No objetivos

- Integración con Google Calendar u Outlook.
- Reuniones con invitados externos.
- Gestión de proyectos, dependencias o diagramas de Gantt.
- Reemplazar el asistente Tirra; ambos deben crear actividades mediante el mismo dominio.

## Criterios de aceptación

- Una actividad personal se crea en menos de diez segundos y aparece inmediatamente.
- Una tarea puede asignarse a cualquier usuario activo desde carga manual.
- Ningún selector semanal manual se guarda como `none`.
- Semana y Mes navegan por períodos y el mes contiene 42 celdas.
- Reprogramar una vencida la retira de Vencidos sin recargar.
- Una recurrencia mensual del día 31 nunca salta un mes.
- Un cron demorado más de cinco minutos recupera el aviso una sola vez.
- La experiencia funciona con teclado, mouse y pantalla táctil.

