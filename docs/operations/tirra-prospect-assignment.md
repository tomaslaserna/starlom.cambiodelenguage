# Prospectos con vendedor desde LA TIRRA y Siri

Funciones: crear un prospecto del CRM con un vendedor indicado y asignar/reasignar un prospecto registrado activo. No cambia la cartera de clientes, ni asigna automáticamente fichas de la base externa que todavía no sean prospectos del CRM.

Comandos de ejemplo:
- «Asigná el prospecto Restaurante El Molino a Francisco».
- «Creá el prospecto Restaurante El Molino, teléfono 351…, y asignalo a Francisco».

El chat prepara una tarjeta. Siri prepara una opción con resumen y código firmado. Se muestran prospecto, contacto y vendedor; al reasignar se muestra también el responsable anterior. El alta por Siri incluye correo, rubro, localidad y notas para revisar errores de dictado. No se escribe en crm_leads antes de confirmar.

Requisitos: Administrador/Jefe vigente en la empresa, cuenta y vendedor activos. El rol y las pertenencias se vuelven a consultar y bloquear dentro de la transacción. Si hay varios prospectos o vendedores posibles, se pide precisar. Los alias de cartera compartidos entre personas bloquean la asignación hasta diferenciar los nombres; no se elige al primero.

## Siri
En https://starlim.vercel.app/tirra/atajos crear una nueva vinculación y marcar **Crear y asignar prospectos**. Copiar Authorization completo a prepare y confirm del mismo atajo. Las claves anteriores conservan exclusivamente observaciones: el despliegue no amplía sus permisos, incluidas las compartidas en enlaces de iCloud. No se emitieron claves reales durante desarrollo.

El protocolo del atajo permanece: texto → prepare → choices → seleccionar opción → summary → alerta con Cancelar → draft → confirm con decision=confirm. Una propuesta es válida por diez minutos. El mensaje final debe venir de la respuesta del servidor, nunca de un texto fijo del atajo.

La configuración física del iPhone y el problema de formato del borrador ya reportado siguen requiriendo la prueba del usuario. Añadir esta función no implica que se haya resuelto ese problema del atajo. No compartir un enlace iCloud que contenga Authorization.

## Integridad
- Confirmar la misma propuesta devuelve el resultado anterior sin repetir la asignación.
- El responsable anterior debe coincidir al confirmar; si cambió se exige una propuesta nueva.
- Si el vendedor se desactiva, se cancela el alta/asignación.
- Dos propuestas de alta de la misma empresa serializan comprobación e inserción; Siri bloquea duplicados y no fuerza crearlos.
- Etapas, seguimientos, recordatorios y conversión del prospecto usan bloqueo de fila en su transacción para no escribir tras una reasignación ajena.
- Convertir a cliente y marcar convertido es una transacción única: un fallo no deja un cliente huérfano.
- Auditoría crm.lead.assigned identifica al operador, vendedor y prospecto. La base compartida no se convierte en una lista privada.

Validación: pruebas SQL locales y recorrido integrado de API/propuesta/ejecución sin modificar prospectos reales. Siri y la interpretación con el modelo real deben validarse con el dueño antes de ampliar el piloto al equipo.

## Compatibilidad con propietarios del Motor de ventas
La confirmación sincroniza crm_leads y los propietarios UUID de crm_prospect_states, incluidos los alias fusionados. Se conserva una huella del conjunto de fichas y responsables previo: cambios entre resumen y confirmación exigen preparar otra propuesta. Los resúmenes de chat y Siri muestran el mismo responsable efectivo.

Las asignaciones desde la base compartida también sincronizan el CRM. Un vendedor no puede tomar una cartera legacy ajena aunque todavía no exista propietario UUID. Repetir completa estados faltantes sin repetir eventos existentes. Toda ejecución está dentro de un savepoint: un rechazo no conserva cambios parciales ni auditorías parciales.

Revisión: corregidos alias ambiguos, sesiones administrativas obsoletas, carrera con conversión, altas simultáneas, campos omitidos del resumen y puente con propietarios compartidos. Validada autorización bajo rol runtime con política RLS de empresa solo lectura; se comprueba empresa activa sin bloquear su fila.

Limitación de suite base: replenishment-alert-counts.test.mjs se bloquea también fuera de este cambio; se ejecutan y reportan por separado el resto de pruebas, voz, lint y build. No se modificó compras para ocultarlo.
