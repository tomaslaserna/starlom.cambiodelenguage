# LA TIRRA desde Atajos de iPhone

## Resultado acordado
El usuario aprobó dictar a Siri o compartir una foto, recibir el resumen y confirmar desde Atajos, sin navegar por el ERP. El piloto es personal, en su iPhone 13 Pro. La configuración inicial puede requerir ingresar al ERP; el uso diario no debe depender de cookies de Safari. Doble toque desactivado inicialmente. No iniciar grabación por abrir un acceso accidental.

## Estado comprobado
Ya existen extracción temporal de foto/texto, búsqueda de clientes con cartera, guardado transaccional e idempotente de observaciones, auditoría y avisos en pedidos/presupuestos. Las rutas actuales exigen sesión web. No existe aún una conexión de Atajos para este flujo. La integración OAuth de Dot es otro protocolo; no otorgarle acceso adicional para resolver este piloto.

## Enfoque
Atajos nativos + API acotada del ERP. Evitar una app iOS nueva: exige otra distribución y mantenimiento. El acceso web previo permanece como alternativa, pero no cumple el uso diario solicitado.

Vinculación inicial autenticada con cuenta del piloto. Credencial aleatoria individual, revocable, con vencimiento de 30 días y almacenada como hash en servidor; nunca usar contraseña del ERP, cookie de sesión ni claves de infraestructura. Mostrar la credencial solo una vez al usuario. Limitarla a preparar notas y anexar observaciones a clientes autorizados. Revalidar usuario, empresa y permisos en cada llamada. No prometer almacenamiento en llavero: una credencial incorporada a Atajos puede sincronizarse por iCloud y no debe compartirse con el atajo.

Dictado: Siri → Dictar texto → API preparar → elegir cliente si hay ambigüedad → escuchar/ver resumen → confirmar explícitamente → API confirmar → mensaje de resultado. El servidor firma el borrador con cliente, nota, usuario, dispositivo, identificador y vencimiento de 10 minutos. Confirmación rechaza borrador alterado, vencido o de otro dispositivo. Reutilizar la idempotencia existente para reintentos y no duplicar notas.

Fotos: Compartir imagen → convertir a JPEG y reducir tamaño → API preparar → mismo resumen y confirmación. Texto ilegible o cliente incierto requieren corrección/selección; nunca elegir automáticamente entre varias coincidencias. La foto no se almacena en Storage ni en la ficha. Al procesarla se envía al proveedor de IA configurado.

Sin internet no mostrar éxito ni encolar envíos automáticos. Cancelar no escribe. Vencimiento/revocación exige volver a vincular. Confirmación dentro de Atajos; Siri y pantalla bloqueada requieren prueba física. No prometer funcionamiento completamente manos libres antes de probarlo.

## Alcance inicial
Solo observaciones de clientes, sin crear pedidos, modificar precios, facturar o cobrar. Recordatorios: fase posterior, usando el modelo de tareas existente, después de validar este recorrido. No volver a cargar la nota real ya guardada de La Cascada.

## Entrega y aceptación
Instrucciones de instalación y conexión, atajo de dictado y atajo de fotos. No ofrecer un archivo instalable como terminado sin haberlo firmado/importado en un dispositivo Apple. Primera prueba con nota ficticia sin guardar; luego una nota real confirmada por el usuario. Validar cancelación, cliente ambiguo, reintento, revocación y Siri en iPhone antes de habilitar al equipo.

Decisión de implementación: para cubrir la pérdida de respuesta y el reinicio del atajo, deduplicar también por hash de la entrada original, cliente y vinculación. La misma entrada durante esa vinculación recupera el resultado previo, aunque la IA cambie la redacción; una novedad distinta requiere ampliar/cambiar el dictado. Hash y dispositivo se auditan, sin guardar foto/audio. La selección entrega un diccionario con claves fijas summary/draft; homónimos sin datos reconocibles se bloquean.

Estado: implementación de conexión directa preparada y probada en servidor. Instalación y ejecución física en iPhone pendientes.
