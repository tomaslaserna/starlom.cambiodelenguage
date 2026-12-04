# LA TIRRA directa desde Atajos — iPhone personal

## Estado y alcance
Conexión para dictado y foto, sin abrir Safari en el uso cotidiano. Configuración y revocación: https://starlim.vercel.app/tirra/atajos. Usuario del piloto: Augusto; versión informada de iOS: 26.6. La ejecución física, los permisos y la interacción de Siri con pantalla bloqueada deben verificarse en ese teléfono. No hay archivo .shortcut firmado/importado ni enlace iCloud de instalación verificado desde Windows: la primera configuración es manual, guiada desde esa página.

La vinculación solo habilita preparar y confirmar observaciones de clientes con los permisos del titular. No permite pedidos, stock, precios, cobros ni facturación. Recordatorios quedan fuera de esta primera prueba. No repetir para probar la nota de La Cascada ya guardada.

## Vinculación inicial
Abrir la página en Safari, ingresar al ERP si hace falta y pulsar Crear vinculación de mi iPhone. La clave se muestra una sola vez, en formato completo `Bearer …`, para copiar al encabezado Authorization de las dos llamadas del atajo. No enviarla por chat ni compartir el atajo que la contiene. Solo se almacena su hash en el servidor; el atajo puede sincronizarse por iCloud según la configuración del propietario.

Vence a los 30 días. Máximo dos vinculaciones activas por usuario. La misma página permite revocar. Volver a vincular al vencer requiere reemplazar Authorization en las dos llamadas. No emitir claves reales durante validaciones del agente.

## Dictado: configuración exacta
La guía de la página contiene los pasos y variables. Resumen del contrato:

1. Dictar texto → variable Nota.
2. Obtener contenido de URL → POST `https://starlim.vercel.app/api/tirra/shortcuts/prepare`, Authorization personal, JSON `text` = Nota.
3. Conservar respuesta como Preparación. Si `ok` es falso, mostrar `error` y detener; no seguir con valores vacíos. Si falla la red, no anunciar éxito.
4. Obtener `choices` de Preparación: **diccionario**, sin convertir a texto ni extraer todas las claves. Seleccionar de la lista, selección única. Esta acción muestra las claves y devuelve el valor elegido; conservar ese **diccionario** como Opción elegida.
5. Obtener la clave fija `summary` de Opción elegida → Resumen. Leer texto; Mostrar alerta con Resumen y botón Cancelar activado. Cancelar detiene el atajo. Una notificación no es confirmación.
6. Solo después de la alerta aceptada, obtener la clave fija `draft` de Opción elegida → Borrador.
7. POST `https://starlim.vercel.app/api/tirra/shortcuts/confirm`, mismo Authorization, JSON `draft` = Borrador y `decision` = texto literal `confirm`.
8. Comprobar `ok`: si falso mostrar error y detener; si verdadero leer `message`. No usar una frase de éxito fija sin comprobar el servidor.

El resumen incluye nombre, razón social, dirección/CUIT disponibles y advertencias. Fichas indistinguibles bloquean la preparación hasta corregirlas en el ERP. Cuando el texto sea ilegible o falte un dato, cancelar y dictar la instrucción aclarada.

Apple documenta que Seleccionar de la lista sobre un diccionario entrega el valor asociado: https://support.apple.com/en-mt/guide/shortcuts/apd43b69f337/ios. Esto evita usar nombres con puntos como rutas de diccionario: https://support.apple.com/en-ca/guide/shortcuts/apdf01294032/ios. Alerta con cancelación: https://support.apple.com/es-us/guide/shortcuts/-apdb9661c761/ios.

## Fotos desde Compartir
Duplicar el atajo, nombrar Foto para la Tirra y habilitarlo en Compartir solo para Imágenes. Recibir una imagen, redimensionar a 1600 px, convertir a JPEG sin metadatos. Cambiar prepare a cuerpo Formulario: `photo` tipo Archivo = imagen convertida, `text` tipo Texto = preferencias del cliente de esta nota (agregar nombre de ficha si hace falta). Mantener Authorization. No escribir Content-Type manualmente: Atajos agrega el boundary. Límite imagen 3 MB, cuerpo completo 4 MB. Conservar selección, resumen, alerta y confirmación.

## Reintentos y cancelación
Abrir no graba. Iniciar dictado es voluntario. Preparar no agrega observaciones. La confirmación es una llamada separada con borrador firmado de diez minutos, ligado a usuario, empresa y dispositivo. Cada llamada revalida identidad y permisos.

La misma entrada original normalizada para el mismo cliente desde la misma vinculación se trata como una sola captura, incluso al reiniciar el atajo después de perder la respuesta o si la IA reformula el texto. Se recupera el resultado previo y no se vuelve a anexar. Esto implica que repetir una preferencia idéntica durante esa vinculación no genera otra nota fechada: para registrar una nueva novedad, ampliar o cambiar el dictado. Para fotos, se incluye el hash de la imagen convertida. No se deduplican entradas diferentes solo por parecido semántico.

No hay cola ni reenvío automático sin conexión. Si la confirmación dio timeout, verificar la ficha o repetir el mismo envío; no asumir que falló ni anunciar guardado antes de recibir confirmación. Revocar bloquea también borradores preparados antes de la revocación.

## Validación en el iPhone — pendiente
- Dictar y cancelar: cero observaciones nuevas.
- Preparar una nota real, revisar cliente y confirmar; verificar ficha y auditoría.
- Reintentar el mismo borrador y reiniciar con la misma entrada: no duplica.
- Imagen manuscrita clara/ilegible y homónimos: selección reconocible o bloqueo.
- Revocar y repetir: acceso rechazado.
- Siri con pantalla desbloqueada y bloqueada; verificar si la alerta exige un toque. No prometer confirmación completamente manos libres.
- Doble toque apagado inicialmente. Cualquier atajo futuro que lo use deberá comenzar con elección/confirmación, sin arrancar micrófono directamente por un toque accidental.
