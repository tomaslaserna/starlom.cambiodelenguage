# Carrera de Ventas en Vivo — diseño

## Intención

Incorporar dentro de **Motor de ventas** una pantalla proyectable que haga visible el avance mensual de Starlim hacia una única meta comercial y muestre, de forma motivadora y verificable, cuánto aporta cada vendedor. La competencia debe ayudar a sostener ritmo y celebrar cierres, sin alterar comisiones ni convertir el ranking en una evaluación laboral aislada.

## Decisiones confirmadas

- Motor de ventas tendrá tres submenús claramente separados: **Misiones**, **Vendedores** y **Perfil de vendedor**.
- **Vendedores** será la Carrera de Ventas en Vivo.
- La meta mensual es grupal, por marca, no una meta individual por vendedor.
- La meta inicial será **$30.000.000**.
- Participan **Augusto Finocchietti, Lucas La Serna, Matías Ferrer y Francisco Valdés**.
- Augusto, como CEO y administrador, podrá cambiar la meta mensual.
- La carrera suma una operación recién cuando queda entregada.
- Los $30.000.000 y los aportes se miden con el importe final IVA incluido.
- Al comenzar un mes, la última meta se copia automáticamente y luego puede ser modificada por Augusto.
- Las ventas sin atribución individual suman a la meta de Starlim, pero no favorecen a ningún vendedor.
- La suma de los aportes individuales y el bloque **Sin asignar** debe coincidir exactamente con la venta computada para la marca.

## Objetivos

- Mostrar el avance grupal hacia la meta mensual con una lectura inmediata.
- Construir un ranking vivo de aporte individual sin inventar ventas ni duplicarlas.
- Hacer visible cualquier venta sin vendedor para que el total sea explicable y corregible.
- Permitir uso normal y modo pantalla completa/proyección.
- Actualizar la pantalla automáticamente durante la jornada.
- Reutilizar las identidades comerciales y la lógica contable ya existentes.

## No objetivos y antiobjetivos

- No modifica porcentajes, liberación ni elegibilidad de comisiones.
- No reemplaza el score de vendedor ni mezcla cobranza, reactivación o captación dentro de la posición de carrera.
- No crea metas personales.
- No asigna automáticamente ventas sin vendedor.
- No premia presupuestos pendientes como si fueran ventas.
- No usa ventas cargadas, confirmadas o canceladas: sólo operaciones efectivamente entregadas.
- No debe mostrar un total grupal distinto de la suma explicada en pantalla.
- No se hardcodeará la autorización a un nombre de persona; la edición de meta dependerá del rol administrador.

## Enfoques considerados

### 1. Ranking por monto absoluto con metas personales

Es simple, pero contradice la decisión de tener una sola meta de marca y exige repartir objetivos arbitrarios.

### 2. Meta grupal con aporte individual — elegido

La empresa avanza contra una sola meta. Cada vendedor muestra su aporte al total y la categoría Sin asignar explica la diferencia. Es transparente, competitivo y conserva el objetivo compartido.

### 3. Ranking por puntos híbridos

Podría combinar ventas, clientes nuevos, cobranza y reactivaciones, pero sería menos auditable y duplicaría la función del score comercial.

## Métrica comercial

### Período

- Mes calendario vigente en `America/Buenos_Aires`.
- Desde el primer día local del mes hasta el instante actual.
- La pantalla identifica claramente mes, última actualización y días restantes.

### Venta computable

- Pedido/venta canónica del ERP con estado normalizado `entregado`.
- Se excluyen canceladas, duplicados o fuentes no canónicas.
- Importe final IVA incluido, ajustado por notas de crédito y débito operativas vigentes, reutilizando las expresiones contables del ERP.
- Una venta se contabiliza una sola vez.

### Atribución

- Si `sales.seller_id` coincide con un participante habilitado, el importe final suma a su carril.
- Si falta `seller_id` o apunta a alguien fuera de la carrera, suma a **Sin asignar**.
- `venta_marca = suma(participantes) + sin_asignar` debe validarse tanto en dominio como en pruebas.
- El ranking individual se ordena por aporte final IVA incluido descendente; desempata cantidad de ventas entregadas y luego nombre.
- Sin asignar nunca ocupa una posición del ranking.

### Meta

- Nueva meta mensual por empresa y período, inicialmente $30.000.000 para diciembre de 2026.
- Al comenzar un mes futuro, el sistema copia automáticamente la última meta vigente. El administrador puede cambiarla en cualquier momento y el nuevo valor rige para todo ese mes.
- Sólo un usuario con rol normalizado `administrador` puede modificarla.
- Cada cambio registra actor, valor anterior, valor nuevo y fecha.

## Participantes

- La participación se guarda por `profile_id`, empresa y estado habilitado; no por texto de vendedor.
- La migración inicial habilita los cuatro perfiles confirmados mediante coincidencias canónicas seguras y auditables.
- La carrera puede leer perfiles activos aunque no sean elegibles para comisión.
- Un participante inactivo deja de aparecer en futuras carreras, pero su aporte histórico no se pierde: pasa a Sin asignar si ya no integra el plantel visible del período.
- La administración de participantes no forma parte de esta primera versión; se deja el modelo listo para incorporarla sin migrar datos otra vez.

## Navegación

Dentro de Motor de ventas:

1. **Misiones** → `/sales-engine`
2. **Vendedores** → `/sales-engine/vendors`
3. **Perfil de vendedor** → `/sales-engine/profile`

La pantalla histórica de RR.HH. `/employees/vendors` conserva su función administrativa mientras la Carrera pasa a ser la vista comercial principal. No se duplicará la lógica de comisiones.

## Diseño de pantalla

### Encabezado

- Título: `Carrera de Ventas en Vivo`.
- Mes en curso y hora de última actualización.
- Botón `Pantalla completa`.
- Para administradores: botón `Cambiar meta` con formulario seguro y confirmación del nuevo valor.

### Meta grupal

- Número principal: `$ vendido / $30.000.000`.
- Porcentaje grande y barra/pista de progreso.
- Importe faltante para llegar a la meta.
- Días restantes del mes y ritmo diario requerido para alcanzarla.
- Si se supera el 100%, la pista continúa mostrando el excedente sin recortar la cifra real.

### Pista de vendedores

- Un carril por Augusto, Lucas, Matías y Francisco.
- Avatar/iniciales, posición, importe aportado, cantidad de ventas y porcentaje de la meta grupal.
- El avance visual de cada carril es `aporte / meta grupal`; no simula una meta personal.
- Orden por ranking, con animación moderada cuando cambia una posición.
- El primer puesto se destaca sin ocultar el avance del resto.

### Ranking y explicación

- Tabla compacta con puesto, vendedor, aporte final IVA incluido, ventas entregadas, última venta y participación en el total de marca.
- Tarjeta separada **Sin asignar**, con monto y cantidad de ventas, enlazable al flujo existente para revisar atribuciones cuando el usuario tenga permiso.
- Línea de conciliación visible: `Aportes + Sin asignar = Total Starlim`.

### Estados

- Sin ventas: todos parten en cero y se conserva la meta.
- Sin meta: la carrera se muestra, pero el progreso porcentual queda bloqueado con aviso para el administrador.
- Error temporal: conserva la última lectura válida y muestra que la actualización está demorada; no reemplaza cifras por cero.
- Venta corregida o anulada: el aporte retrocede en la siguiente actualización y el total sigue conciliando.

## Actualización “en vivo”

- Endpoint privado de sólo lectura para el snapshot de carrera.
- Refresco cada 15 segundos mientras la pestaña está visible.
- Se pausa cuando queda oculta y actualiza inmediatamente al volver.
- Sin WebSockets en esta primera versión: el polling es suficiente para una pantalla de oficina, reutiliza la infraestructura actual y evita una dependencia adicional.
- El cliente compara el snapshot anterior para animar cambios; el servidor es siempre la fuente de verdad.

## Datos y seguridad

- Nueva tabla tenant-safe para metas mensuales de equipo, con índice único por empresa y período.
- Nueva tabla tenant-safe para participantes por `profile_id`.
- Auditoría de cambios de meta.
- Lectura disponible para usuarios con acceso a Motor de ventas.
- Escritura de meta restringida en servidor al rol administrador, sin confiar en ocultar el botón.
- Todas las consultas llevan `empresa_id` y usan el contexto de empresa existente.

## Rendimiento

- Una consulta agregada por período, no una consulta por vendedor.
- El snapshot incluye total, carriles, Sin asignar, última actualización y meta.
- Se evita reconciliar comisiones para calcular la carrera porque Augusto y Lucas participan aunque no sean comisionables.
- Si fuera necesario, se añade un índice compuesto sobre empresa, estado y fecha comercial de ventas.

## Validación

- Prueba de dominio: los cuatro participantes, más Sin asignar, concilian exactamente con el total.
- Pruebas de período y zona horaria de Buenos Aires.
- Pruebas de importe final IVA incluido y ajustes NC/ND.
- Pruebas de exclusión de ventas no entregadas, canceladas, duplicadas y de otra empresa.
- Prueba de ranking y desempate.
- Prueba de permisos: vendedor lee, administrador edita, otros roles no editan.
- Prueba de actualización visible/oculta y conservación de la última lectura ante error.
- Prueba de navegación con los tres submenús.
- Compilación y suite completa antes de publicar.

## Decisiones dejadas al constructor

- Colores exactos, iconografía y microanimaciones dentro del sistema visual actual.
- Intervalo de animación y transición, respetando `prefers-reduced-motion`.
- Forma concreta del modal de cambio de meta usando componentes existentes.
- Índices adicionales sólo si el plan de consulta o las pruebas de producción los justifican.
