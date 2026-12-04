# Captura rápida de LA TIRRA — piloto personal

## Qué se prueba

`https://starlim.vercel.app/tirra/rapido`

Piloto limitado a las dos cuentas existentes del solicitante en empresa 1. No se agregó un menú para el resto del equipo. Cada llamada conserva la autenticación y los permisos del ERP. Una sesión vencida requiere volver a ingresar; el acceso directo no elimina ese control ni promete funcionar bloqueado.

La primera operación es agregar preferencias u observaciones al cliente. No crea pedidos, presupuestos, facturas, entregas ni cobros. Los recordatorios siguen disponibles por el chat habitual de LA TIRRA, con su confirmación existente.

## Probar desde Safari en iPhone

1. Abrir el enlace e ingresar con la cuenta habitual si lo solicita.
2. Elegir una foto o pulsar Grabar un dictado. Al abrir la pantalla, el micrófono permanece apagado.
3. Pulsar Leer y preparar nota. Revisar el cliente, la transcripción y las advertencias. Se puede editar todo antes de guardar.
4. Si hay ambigüedades, aclararlas y marcar que fueron revisadas. Elegir explícitamente el cliente cuando existan varias coincidencias.
5. Pulsar Guardar observación en [cliente]. Verificar el resultado en la ficha. Se anexa sin borrar el texto anterior.
6. Revisar que las observaciones aparezcan al seleccionar el cliente en pedidos y presupuestos. LA TIRRA recupera las preferencias en el historial/patrón comercial y debe contrastarlas con sus recomendaciones.

## Atajo simple de Siri — recomendado para la primera prueba

En Atajos crear un atajo llamado **Nota para la Tirra**, con una sola acción **Abrir URLs** y el enlace del piloto. Ejecutar primero desde el botón del propio atajo; después decir «Siri, nota para la Tirra». Este atajo solo abre la pantalla, nunca graba ni guarda.

## Dictado desde Siri — atajo separado y optativo

Crear otro atajo, **Dictar para la Tirra**:

1. Dictar texto.
2. Codificar URL del texto dictado (codificar, no decodificar).
3. Texto: `https://starlim.vercel.app/tirra/rapido#nota=` seguido de la variable codificada.
4. Abrir URLs con ese texto.

El dictado llega al editor para preparar y revisar. El fragmento no llega al servidor en el GET y se elimina de la barra tras cargar. No se envía a la IA ni se guarda por abrir el enlace. Es necesario comprobar el comportamiento real con Siri y la pantalla bloqueada en el iPhone; no se declara probado desde el ordenador.

## Compartir una foto desde Fotos — optativo

Crear **Enviar foto a la Tirra**: habilitar recepción de Imágenes en la hoja Compartir → Extraer texto de la imagen → Codificar URL → componer el enlace con `#nota=` y esa variable → Abrir URLs. La lectura manuscrita de iOS puede tener errores. También se puede usar directamente la cámara del piloto y su lectura asistida.

## Doble toque atrás

Dejar desactivado en la primera prueba. Si luego se usa: Ajustes → Accesibilidad → Tocar → Tocar atrás → asociar **solo el atajo simple Nota para la Tirra**. No asociar el que comienza dictando. Un disparo accidental debe abrir como máximo la pantalla, con micrófono apagado y sin modificar clientes.

## Controles y límites

- Cámara/archivo solo por selección voluntaria; conversión local a JPEG sin metadatos y máximo 1800 px.
- No hay cargas a Storage, localStorage, ni base de datos al leer una foto o transcribir un audio. El contenido se procesa temporalmente y, al solicitar lectura/transcripción, se envía al proveedor de IA configurado.
- Audio: máximo 90 segundos; cancelar, salir de la pantalla o desmontar invalida el permiso pendiente y cierra los tracks. Un permiso tardío no reactiva el micrófono.
- Confirmación: permiso clientes.editar, piloto, cartera y empresa comprobados en servidor. Se serializan reintentos por captura/usuario/empresa; un intento con igual identificador y contenido no se duplica.
- Guardado append-only, con bloqueo de fila, auditoría y conservación del contenido anterior. Límite de nota 4000 caracteres; límite de ficha acumulada 24000.
- Las preferencias de texto son contexto y aviso operativo. No son reglas automáticas de validación de cada producto ni autorizaciones para ejecutar acciones.

## Validación pendiente en el teléfono

Comprobar inicio desde Siri, autenticación en Safari, cámara, permiso de micrófono aceptado/rechazado/cancelado, transcripción de una nota real, lectura de foto, selección correcta de cliente, confirmación y descarte. No configurar mientras se conduce.
