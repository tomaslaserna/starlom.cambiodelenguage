# Asignación de prospectos desde Siri y LA TIRRA

Alcance solicitado: crear un prospecto para un vendedor elegido y reasignar uno registrado, por voz o chat, con confirmación. Usar crm_leads y assigned_seller existentes; conservar la base compartida y las carteras de clientes sin cambios. Esta etapa opera sobre prospectos registrados, no reasigna automáticamente clientes activos o fichas externas que no sean prospectos del CRM.

Arquitectura: servicios transaccionales comunes de asignación, propuestas persistidas de LA TIRRA para confirmar una sola vez y borradores firmados ligados al iPhone. Revalidar vendedor activo, empresa, rol administrativo y responsable previo al confirmar. No elegir el primero si hay homónimos. Alta duplicada se bloquea en Siri; el chat mantiene su confirmación de duplicado existente.

Las claves anteriores de iPhone siguen limitadas a observaciones. Habilitar prospectos requiere una vinculación nueva con capacidad explícita, desde la configuración autenticada del piloto. No usar las claves compartidas en iCloud para probar escrituras nuevas.

## Pasos
- [x] Servicio de búsqueda de vendedores/prospectos y asignación: pruebas SQL con empresa ajena, vendedor inactivo, nombres ambiguos, reasignación obsoleta y reintento sin doble auditoría.
- [x] Ampliar propuestas, ejecución, herramientas y tarjeta de chat; alta con vendedor y nueva acción prospect_assign. Reutilizar created_by del operador y el seguimiento del CRM.
- [x] Ampliar permisos explícitos de dispositivo y reconocimiento de comandos en prepare; envolver la propuesta con firma y confirmar por el mismo protocolo del atajo. Mantener compatibilidad con observaciones.
- [x] Probar, revisar y publicar. Instalar o ampliar la vinculación requiere al usuario en su iPhone; no declarar prueba física realizada ni asignar prospectos reales como prueba.

Ejemplos: «Asigná el prospecto Restaurante El Molino a Francisco» y «Creá el prospecto Restaurante El Molino, teléfono…, y asignalo a Francisco». Resumen: negocio identificable, vendedor anterior, vendedor elegido, datos del alta si corresponde. Cancelar no modifica crm_leads.

## Integracion y evidencia de cierre
Se integro con los responsables compartidos publicados en origin/main d7c3fc9 durante este desarrollo. El puente sincroniza CRM y alias de base compartida, verifica huella de responsables, limita apropiaciones legacy y revierte ejecuciones parciales con savepoint. Se mantuvieron las carteras de clientes.

Validacion: 548 pruebas generales sin la prueba preexistente bloqueada replenishment-alert-counts; 33 de voz; 40 pruebas dirigidas tras los ultimos ajustes; lint y build correctos. Migracion tirra_prospect_assignment aplicada. No se emitieron claves personales ni se escribieron prospectos reales de prueba. El iPhone y su DRAFT_FORMAT siguen pendientes de validacion fisica.
