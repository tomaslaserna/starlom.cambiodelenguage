# Piloto personal de captura rápida de LA TIRRA

## Diseño y alcance autorizados
Prueba en iPhone 13 Pro, antes de extender al equipo. La entrada es foto, dictado o texto; la primera acción es anexar preferencias a observaciones del cliente. Siri abre el acceso directo; doble toque queda optativo y no activa grabación. Nada se guarda por abrir, seleccionar foto, grabar o leer una imagen.

Flujo: captura voluntaria → lectura temporal → cliente visible y nota editable → confirmación explícita → anexar sin borrar observaciones previas. Los puntos ambiguos requieren revisión. No se crean pedidos, presupuestos, entregas ni cobros desde esta captura. La sesión del ERP y sus permisos siguen siendo necesarios; no se promete operación con pantalla bloqueada.

Privacidad: foto/audio solo en memoria, sin Storage ni localStorage. El texto importado de Atajos viaja en fragmento URL y se retira de la barra al cargar. El piloto se limita a las cuentas verificadas del solicitante y empresa correspondiente. El guardado comprueba permiso, cliente, confirmación e idempotencia en servidor y deja auditoría con usuario.

Persistencia: clients.notes existente; anexado transaccional con bloqueo de fila y clave de captura. Las preferencias se muestran en pedidos y presupuestos, y se incluyen en el contexto comercial de LA TIRRA. No hay validación automática de cada preferencia redactada en lenguaje natural.

## Plan de ejecución
- [x] Probar validación de captura, acceso de piloto e idempotencia con SQL real en PGlite.
- [x] Implementar API de lectura sin escrituras y API de confirmación separada.
- [x] Implementar página móvil con cámara, texto y grabación voluntaria.
- [x] Mostrar observaciones en carga de pedidos/presupuestos y en contexto comercial de LA TIRRA.
- [x] Documentar configuración de Atajos y prueba real en el teléfono.
- [ ] Revisar, validar y publicar; comprobar autenticación y acceso público restringido.

## Validación en el dispositivo (requiere al usuario)
Abrir por Siri; comprobar solicitud de desbloqueo/sesión; abrir y cancelar sin guardar; preparar nota de cliente y verificar texto; confirmar una vez y comprobar observación; repetir y verificar que no duplica; doble toque optativo solo después. No se declara validado el micrófono físico hasta completar estos pasos en iPhone.

