# Calendario operativo de Starlim — Diseño

## Intención

Convertir el calendario en el centro operativo compartido de Starlim sin perder la sensación de agenda personal. Registrar un compromiso debe ser más rápido que anotarlo en el celular y, al mismo tiempo, debe quedar conectado con las personas y operaciones del ERP.

La pantalla inicial responde primero «¿qué tengo que hacer hoy?» y después «¿qué está ocurriendo en el equipo?».

## Objetivos

- Crear un recordatorio útil en segundos desde cualquier pantalla.
- Mostrar una agenda personal limpia con acceso inmediato a la operación compartida.
- Coordinar tareas entre ventas, administración, cobranzas, compras y depósito.
- Vincular recordatorios con clientes, prospectos, presupuestos, pedidos, cobranzas, proveedores o compras.
- Permitir completar, posponer, editar, reasignar y cancelar sin recorrer formularios largos.
- Mantener trazabilidad: quién creó, recibió, modificó y completó cada actividad.
- Usar notificaciones móviles para despertar al usuario, sin exponer información sensible en la pantalla bloqueada.
- Incorporar interpretación de lenguaje natural como ayuda, siempre con confirmación visible.

## No objetivos de esta etapa

- Reemplazar Google Calendar, Outlook o calendarios personales externos.
- Organizar reuniones con invitados externos.
- Convertir el calendario en un sistema de proyectos con dependencias, diagramas de Gantt o control horario.
- Permitir que una interpretación automática guarde actividades ambiguas sin confirmación.

## Antiobjetivos

El resultado sería un fracaso si:

- crear algo exige completar más campos que hoy;
- el usuario recibe demasiadas notificaciones y termina desactivándolas;
- la agenda personal se mezcla visualmente con todas las tareas de la empresa;
- una tarea puede quedar sin responsable o sin momento claro de acción;
- se duplican recordatorios que ya genera automáticamente otro módulo;
- completar una tarea no registra qué ocurrió cuando el resultado importa.

## Enfoques considerados

### 1. Mejorar el formulario actual

Agregar vistas de calendario y algunos atajos conservando el formulario como entrada principal. Tiene bajo riesgo técnico, pero no cambia el hábito: seguiría siendo más rápido anotar en el celular.

### 2. Captura rápida y agenda operativa — elegido

Una barra de captura es la entrada principal. Interpreta texto simple, muestra una confirmación editable y guarda sólo después de la aprobación del usuario. La agenda combina una vista personal inicial con espacios de coordinación del equipo.

Es el mejor equilibrio entre velocidad, control y adopción.

### 3. Asistente completamente conversacional

El usuario delega toda la carga a un asistente. Es flexible, pero aumenta la posibilidad de interpretar mal fechas, responsables o recurrencias y vuelve menos predecible una función operativa.

La interpretación inteligente se incorpora como ayuda dentro del enfoque 2, no como única forma de uso.

## Arquitectura de la experiencia

### Entrada global

El encabezado del ERP incorpora un botón visible `+ Agendar`. También se mantiene un botón flotante en la aplicación móvil.

Al abrirlo aparece una caja enfocada automáticamente:

```text
┌──────────────────────────────────────────────────────────┐
│ ¿Qué querés recordar?                                    │
│ Cobrarle a Café Rauss mañana 10 hs y asignar a Lucas     │
└──────────────────────────────────────────────────────────┘
```

El sistema propone una interpretación:

```text
Cobrarle a Café Rauss
Mañana · 10:00     Responsable: Lucas
Relacionado con: Café Rauss

[Guardar]  [Editar detalles]
```

Nada se guarda hasta tocar `Guardar`. Si falta una fecha, se ofrece una selección rápida; si existe más de un cliente o empleado coincidente, se pide elegir. El texto original queda disponible para corregir la interpretación.

### Entrada manual compacta

`Editar detalles` abre un panel, no una página nueva. Los únicos campos visibles inicialmente son:

- título;
- fecha y hora;
- responsable;
- relación opcional con una entidad del ERP.

`Más opciones` despliega descripción, prioridad, recurrencia, aviso anticipado y nota requerida al completar. Los controles de recurrencia aparecen sólo cuando se selecciona una recurrencia.

## Pantalla principal

La navegación interna se organiza en cinco vistas:

1. **Hoy** — pantalla inicial personal.
2. **Próximos** — semana y agenda cronológica.
3. **Equipo** — coordinación compartida según permisos.
4. **Vencidos** — actividades pendientes que requieren decisión.
5. **Historial** — completados, cancelados y cambios.

En escritorio, Hoy se presenta así:

```text
┌ Hoy ─────────────────────────────── Miércoles 2 de diciembre ┐
│ 09:00  Revisar cobranzas                         [Completar] │
│ 10:00  Llamar a Café Rauss                       [Posponer ▾]│
│ 14:30  Controlar pedido de Minutería                         │
├ Sin horario ────────────────────────────────────────────────┤
│ Preparar lista para Hotel Saint George                       │
├ Resumen del equipo ─────────────────────────────────────────┤
│ 3 pendientes · 1 vencida · 2 esperando respuesta             │
└──────────────────────────────────────────────────────────────┘
```

En móvil se conserva el orden cronológico y las acciones principales se abren deslizando o desde `…`.

### Vista Próximos

- Alterna entre `Agenda`, `Semana` y `Mes`.
- La agenda cronológica es la vista predeterminada en móvil.
- Semana y Mes permiten tocar un espacio para crear una actividad con fecha precargada.
- En escritorio se puede arrastrar una actividad para reprogramarla; antes de aplicar se confirma el cambio.
- Los días muestran carga y vencidos, no sólo cantidad total.

### Vista Equipo

- Filtros por responsable, área, estado, tipo y fecha.
- Cada usuario ve primero su equipo cercano y puede ampliar a todos si su permiso lo permite.
- Las tareas delegadas muestran creador, responsable y estado.
- Un administrador puede reasignar; un usuario común puede devolver la tarea con un motivo, no transferirla silenciosamente.

### Vista Vencidos

No es un cementerio de tareas. Cada fila obliga a decidir:

- completar;
- reprogramar;
- cancelar con motivo;
- reasignar si tiene permiso.

No existe la acción «marcar todo como visto» porque no resuelve el pendiente operativo.

## Tipos y estados

### Tipos visibles

- Recordatorio personal.
- Tarea delegada.
- Seguimiento comercial.
- Cobranza.
- Pedido u operación.
- Compra o proveedor.
- Evento automático del sistema.

Los tipos no requieren carga manual cuando el vínculo permite inferirlos.

### Estados

- Programado.
- Pendiente.
- En curso.
- Esperando respuesta.
- Completado.
- Cancelado.

`Vencido` es una condición calculada, no un estado permanente. Una actividad recurrente completada genera su próxima ocurrencia sin reabrir la anterior.

## Acciones rápidas

Desde una tarjeta o notificación:

- Completar.
- Posponer 15 minutos, 1 hora, mañana o elegir fecha.
- Iniciar / marcar en curso.
- Esperando respuesta, con próxima fecha obligatoria.
- Reasignar, según permiso.
- Abrir la entidad relacionada.
- Editar o cancelar.

Completar puede ser inmediato o pedir una nota cuando la actividad fue delegada, está vinculada a una operación o su creador marcó «solicitar resultado».

## Lenguaje natural

La primera versión reconoce patrones controlados y predecibles:

- hoy, mañana, pasado mañana;
- días de la semana y fechas;
- horas como `10`, `10 hs` o `14:30`;
- `en 15 minutos`, `en una hora`;
- `asignar a <usuario>`;
- `todos los lunes`, `cada mes`, `diariamente`;
- nombres de clientes, prospectos y proveedores existentes.

Cuando la interpretación tiene baja confianza, no adivina. Conserva el título y solicita únicamente el dato faltante. Siempre presenta fecha, hora, responsable, recurrencia y vínculo antes de guardar.

## Integración con el ERP

Los módulos pueden crear actividades mediante un único servicio de agenda, evitando SQL y reglas duplicadas.

Ejemplos:

- un presupuesto puede crear «Recontactar» con vínculo directo;
- una cuenta corriente puede crear «Cobrar»;
- un pedido puede crear «Controlar entrega»;
- una compra puede crear «Reclamar al proveedor»;
- Motor de ventas reutiliza las mismas actividades y estados, sin mantener otro calendario paralelo.

Los eventos automáticos aparecen identificados y enlazan a su origen. Si el hecho que los generó deja de existir o cambia de fecha, se actualizan mediante una clave de origen idempotente en vez de duplicarse.

## Notificaciones

- Cada actividad define su momento principal y, opcionalmente, un aviso anticipado.
- La pantalla bloqueada mantiene texto genérico: «Tenés un recordatorio para revisar en Starlim».
- Al tocar, abre directamente el detalle autenticado de la actividad.
- Posponer desde la aplicación actualiza la próxima notificación.
- Las actividades sin responsable nunca generan push.
- Eventos completados o cancelados no notifican.
- La configuración por dispositivo mantiene categorías de Calendario y Cobros.

## Permisos y privacidad

- Cada actividad pertenece a una empresa.
- Un usuario siempre puede ver y gestionar sus recordatorios personales.
- El creador y el responsable ven una tarea delegada.
- Jefes y administradores acceden a la vista Equipo según permisos existentes.
- Las notas y vínculos comerciales no forman parte del payload push.
- Toda creación, reprogramación, reasignación, finalización y cancelación queda auditada.

## Modelo y compatibilidad

La implementación introduce un modelo canónico de actividades que representa recordatorios personales y tareas delegadas con una sola identidad, estados consistentes, responsable por ID y vínculo opcional a entidades del ERP.

Los registros actuales de `recordatorios` y `tareas_asignadas` se migran conservando autor, responsable, fechas, prioridad, recurrencia y estado. Durante la transición, las lecturas antiguas se mantienen mediante una capa compatible; ningún historial se elimina.

Las nuevas relaciones usan identificadores estables de usuario y entidad, no nombres de texto. La recurrencia conserva cada ocurrencia completada para que el historial sea real.

## Métricas de adopción

- Tiempo mediano desde abrir `+ Agendar` hasta guardar.
- Porcentaje de cargas guardadas sin abrir `Más opciones`.
- Actividades completadas, reprogramadas, vencidas y canceladas.
- Notificaciones abiertas y dispositivos con calendario activo.
- Recordatorios creados desde otros módulos frente a recordatorios manuales.
- Pendientes vencidos por responsable, sólo para gestión interna y no como ranking punitivo.

El objetivo inicial es que una actividad simple pueda guardarse en menos de diez segundos y que la mayoría se cree sin abrir el formulario avanzado.

## Implementación por etapas

### Etapa 1 — Núcleo utilizable

- Modelo canónico y migración compatible.
- Captura rápida con confirmación.
- Hoy, Próximos, Equipo, Vencidos e Historial.
- Crear, editar, completar, posponer, cancelar y reasignar.
- Panel manual compacto y diseño móvil.

### Etapa 2 — Integración operativa

- Vínculos con clientes, presupuestos, pedidos, cobranzas, compras y proveedores.
- Entrada global desde el encabezado y accesos contextuales desde cada módulo.
- Unificación con Motor de ventas.
- Notificación directa al detalle y avisos anticipados.

### Etapa 3 — Inteligencia y optimización

- Interpretación controlada de lenguaje natural.
- Sugerencias de horario y responsable basadas en contexto.
- Detección de duplicados y conflictos.
- Métricas de adopción y carga operativa.

La Etapa 1 debe ser útil por sí sola. Ninguna etapa depende de una interpretación por IA para funcionar.

## Criterios de aceptación

- Una actividad personal simple se crea en menos de diez segundos y con una confirmación.
- La pantalla Hoy distingue claramente actividades propias, delegadas y automáticas.
- Es posible completar o posponer desde la lista sin abrir una página nueva.
- Ninguna tarea delegada carece de responsable válido.
- Todos los cambios relevantes quedan auditados.
- Los usuarios sin permiso no pueden ver actividades ajenas ni datos relacionados.
- Las notificaciones canceladas o completadas no se envían.
- La migración conserva el historial existente y no duplica recurrencias.
- La experiencia funciona con teclado, pantalla táctil y aplicación instalada.
