# App móvil instalable de Starlim — diseño aprobado para revisión

Fecha: 2 de diciembre de 2026  
Estado: diseño propuesto, pendiente de aprobación funcional

## Objetivo

Convertir el ERP web existente en una aplicación instalable (PWA) para Android y iPhone, reutilizando la misma autenticación, permisos, datos y reglas de negocio. La primera versión requiere conexión a Internet y está enfocada en el trabajo comercial y de cobranzas desde el celular.

## Alcance funcional de la primera versión

La aplicación permitirá, según los permisos del usuario:

- Iniciar y cerrar sesión con las credenciales actuales.
- Crear, buscar y consultar clientes y su ficha 360.
- Crear, consultar, editar y compartir presupuestos.
- Crear y consultar pedidos y sus estados.
- Descargar y compartir listas de precios.
- Registrar pagos y consultar cuentas corrientes.
- Consultar el calendario de recontactos, vencimientos y tareas.

No se duplicarán estas funciones en una segunda API o base de datos. La PWA usará las rutas y acciones actuales del ERP para que los datos siempre coincidan entre computadora y celular.

## Experiencia móvil

### Navegación principal

La barra inferior tendrá cinco posiciones:

1. **Inicio**: resumen de tareas, notificaciones y accesos recientes.
2. **Clientes**: búsqueda y ficha 360.
3. **Botón +**: alta rápida de cliente, presupuesto, pedido o pago.
4. **Presupuestos**: listado, seguimiento y creación.
5. **Más**: pedidos, listas de precios, cuentas corrientes, calendario y cierre de sesión.

El menú lateral completo seguirá disponible para usuarios con permisos administrativos. La navegación móvil no otorgará permisos nuevos: solamente reorganizará las funciones autorizadas para cada rol.

### Prioridades de uso

- Botones y campos táctiles con tamaño cómodo.
- Buscadores visibles antes que filtros secundarios.
- Acciones principales fijas o accesibles con una mano.
- Formularios divididos en bloques cortos, con validación clara.
- Confirmación explícita antes de registrar pagos o pedidos.
- PDFs y listas descargables mediante el menú nativo de compartir del teléfono cuando el navegador lo permita.

## Instalación

Se agregará:

- Un manifiesto web con nombre **Starlim**, colores, orientación y modo `standalone`.
- Íconos propios en tamaños requeridos, incluidos íconos adaptativos para Android y Apple Touch Icon para iPhone.
- Una invitación discreta para instalar la aplicación cuando el dispositivo lo permita.
- Instrucciones específicas para iPhone: **Compartir → Agregar a pantalla de inicio**, porque iOS no siempre ofrece el mismo aviso automático que Android.

La aplicación instalada abrirá sin la barra habitual del navegador y conservará la URL oficial `starlim.vercel.app`.

## Conectividad y caché

La primera versión será **online**. No permitirá registrar operaciones financieras o comerciales sin conexión para evitar duplicados, precios desactualizados y conflictos de stock.

El service worker almacenará únicamente:

- La estructura visual mínima de la aplicación.
- Íconos y recursos estáticos versionados.
- Una pantalla de “Sin conexión” con botón para reintentar.

No se almacenarán en caché respuestas privadas de clientes, cuentas corrientes, presupuestos, pedidos, pagos ni listas de precios. Toda operación crítica se consultará nuevamente al servidor.

## Seguridad y sesión

- Se mantiene la cookie de sesión actual, `HttpOnly`, `Secure` en producción y `SameSite=Lax`.
- Se mantienen los vencimientos actuales: dos horas de inactividad y doce horas máximas.
- El service worker no interceptará ni guardará endpoints de autenticación o APIs privadas.
- Las pantallas y acciones continuarán validando permisos en el servidor.
- Registrar un pago conservará las validaciones actuales y requerirá confirmación final.
- Al cerrar sesión se limpiarán las cachés de navegación no esenciales y se volverá al login.

## Arquitectura

Se implementará dentro de `apps/web`, sin crear una aplicación paralela:

- `manifest.ts` o manifiesto equivalente dentro de App Router.
- Íconos PWA en `public`.
- Service worker propio, pequeño y auditable, sin introducir una dependencia PWA abandonada o incompatible con Next.js 16.
- Componente cliente para registro del service worker e instalación.
- Evolución de `SellerMobileNavigation` hacia una navegación móvil basada en permisos y disponible para los roles autorizados, no solamente para `vendedor`.
- Ajustes responsivos puntuales en los módulos incluidos en el alcance.

## Manejo de errores

- Sin Internet: pantalla clara, sin formularios parcialmente operativos.
- Sesión vencida: redirección al login y retorno seguro al sistema.
- Error al descargar un PDF: mensaje visible y opción de reintentar.
- Doble toque o conexión lenta: desactivar el botón mientras se registra una operación.
- Actualización disponible: aviso para recargar cuando no haya un formulario con cambios pendientes.

## Verificación

Antes de publicar se validará:

- Instalación y apertura independiente en Android y iPhone.
- Login, renovación y cierre de sesión.
- Permisos de administrador, vendedor y operador.
- Alta y consulta de clientes.
- Alta, consulta y PDF de presupuestos.
- Alta y consulta de pedidos.
- Descarga de listas de precios.
- Pago parcial y total, y consulta de cuenta corriente.
- Calendario y recontactos.
- Comportamiento sin conexión y posterior recuperación.
- Que no se cacheen datos privados ni precios desactualizados.
- Build, pruebas automatizadas y auditoría Lighthouse PWA/móvil.

## Publicación gradual

1. Implementación y pruebas locales.
2. Preview de Vercel para revisión desde uno o dos celulares reales.
3. Corrección de problemas visuales o de flujo.
4. Publicación en producción.
5. Instalación inicial en teléfonos internos y seguimiento de errores.

## Fuera de alcance inicial

- Funcionamiento completo sin señal y sincronización posterior.
- Publicación en Play Store o App Store.
- Notificaciones push con la aplicación cerrada.
- Uso de cámara, biometría o geolocalización en segundo plano.

Estas capacidades pueden incorporarse después con Capacitor o una segunda etapa PWA, sin descartar el trabajo de esta primera versión.
