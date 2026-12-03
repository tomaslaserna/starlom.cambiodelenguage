# Inicio operativo con calendario mensual

## Objetivo

Convertir Inicio en el centro operativo diario del ERP. Al entrar, cada usuario debe entender de inmediato qué tiene que hacer hoy, qué está vencido, qué le corresponde y qué delegó.

## Experiencia

- Eliminar Accesos rápidos: ya existen en la navegación lateral.
- Retirar Pizarrón de la experiencia y del código activo. Sus tablas y datos históricos se conservan.
- Mostrar primero cuatro indicadores: Para hoy, Vencidas, Pendientes para vos y Delegadas abiertas.
- Mostrar un calendario mensual grande, navegable por meses, con seis semanas completas y títulos breves de las tareas dentro de cada día.
- Cada tarea del calendario abre su detalle en Calendario.
- En móvil, conservar la grilla mensual legible mediante desplazamiento horizontal y un ancho mínimo estable.
- Debajo del calendario, conservar el detalle existente de tareas propias/recibidas y delegadas.
- El aviso de instalación de la app queda al final para no desplazar la información operativa principal.

## Reglas de datos

- El calendario incluye actividades activas visibles para el usuario por propiedad, creación o asignación.
- Para hoy se calcula en la zona horaria de Córdoba sobre vencimiento, aviso o inicio, en ese orden.
- Las actividades activas vencidas hace más de siete días se cancelan automáticamente una vez por día.
- La cancelación automática deja motivo y evento de auditoría, y la actividad permanece disponible en Historial.
- Las consultas activas excluyen completadas, canceladas y, como protección transitoria, vencidas hace más de siete días.

## Seguridad y alcance

- La función de mantenimiento no queda ejecutable por roles de aplicación o Data API.
- No se eliminan tablas, migraciones ni datos históricos del Pizarrón.
- No se amplía el alcance de visibilidad de tareas respecto del usuario autenticado.

