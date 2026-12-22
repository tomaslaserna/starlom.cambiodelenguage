# Motor de ventas: embudo comercial automático unificado

## Intención

Agregar al Motor de ventas una lectura ejecutiva y operativa del proceso comercial completo. El objetivo es que vendedores y dirección puedan ver qué oportunidades existen, en qué etapa real están, cuánto dinero representan, qué próximo paso corresponde y qué conversión obtiene el equipo, sin mantener un segundo CRM ni pedirle al vendedor que copie estados manualmente.

El embudo debe complementar la Agenda de hoy: la Agenda responde **qué hago ahora** y el Embudo responde **qué negocio está avanzando, detenido, ganado o perdido**.

## Objetivos

- Unificar prospectos y presupuestos en oportunidades comerciales comprensibles.
- Inferir cada etapa desde hechos ya registrados en el ERP.
- Evitar contar dos veces al mismo cliente o prospecto cuando tenga lead y presupuesto.
- Mostrar cantidad y monto por etapa, antigüedad, responsable y próximo paso.
- Permitir abrir el origen y ejecutar la acción correcta desde cada oportunidad.
- Medir conversiones reales por período y vendedor sin alterar comisiones ni la Carrera de ventas.
- Mantener los permisos actuales: dirección ve el equipo; cada vendedor ve su universo comercial autorizado.

## No objetivos

- No reemplazar la Agenda de hoy, Base prospectos, Carrera de ventas ni Perfil de vendedor.
- No convertir recompra o reactivación sin propuesta concreta en dinero potencial inventado. Esas señales continúan en Misiones y entran al embudo cuando existe un lead o presupuesto.
- No agregar probabilidades ni pronósticos arbitrarios.
- No permitir marcar una oportunidad como ganada sin un hecho real del ERP.
- No modificar el cálculo de comisiones.

## Antipatrones a evitar

- Una columna manual que contradiga el estado real del lead, presupuesto o pedido.
- Sumar todos los presupuestos históricos del mismo cliente como si fueran negocios distintos activos.
- Contar un lead y su presupuesto como dos oportunidades.
- Hacer que un presupuesto vencido parezca más valioso o urgente cuanto más viejo es.
- Mostrar métricas sin posibilidad de abrir el detalle que las compone.

## Enfoques considerados

### 1. Embudo automático unificado — elegido

Construye una vista derivada a partir de leads, presupuestos y cierres existentes. Reduce carga manual, mantiene una única fuente de verdad y sigue la lógica ya usada por el Motor.

### 2. Embudo manual independiente

Permitiría mover tarjetas libremente, pero crearía estados duplicados y oportunidades desactualizadas. Se descarta.

### 3. Embudo limitado a presupuestos

Sería más simple, pero ocultaría la parte previa del proceso y no explicaría la conversión desde prospecto. Se descarta.

## Navegación

Dentro de **Motor de ventas** se agrega el submenú **Embudo**, con ruta `/sales-engine/pipeline`.

El orden queda:

1. Misiones
2. Embudo
3. Vendedores
4. Perfil de vendedor

Las tarjetas resumen y cada etapa son clickeables y llevan al detalle filtrado dentro de la misma pantalla.

## Modelo visible de etapas

El embudo muestra seis etapas:

1. **Sin contactar**: lead activo en estado `nuevo`, sin presupuesto activo asociado.
2. **En conversación**: lead `contactado` o `interesado`, sin presupuesto activo asociado.
3. **Presupuestado**: existe un presupuesto pendiente vigente y faltan más de tres días para su vencimiento.
4. **Por definir**: presupuesto pendiente que vence dentro de tres días o ya venció y continúa accionable.
5. **Ganado**: lead convertido o presupuesto aceptado dentro del período seleccionado. Cuando exista venta vinculada, se muestra el importe real; en caso contrario, el total aceptado.
6. **Perdido**: lead descartado, presupuesto rechazado o seguimiento cerrado por rechazo dentro del período seleccionado.

Las cuatro primeras etapas forman el pipeline abierto. Ganado y Perdido son resultados del período, no backlog acumulado infinito.

## Identidad y deduplicación

Cada oportunidad usa una clave de cuenta determinista, en este orden:

1. `client_id` si existe;
2. teléfono normalizado;
3. correo normalizado;
4. nombre normalizado;
5. ID del documento como último recurso.

Para una misma cuenta:

- Un presupuesto pendiente domina la etapa del lead.
- Se usa el presupuesto pendiente más reciente como documento principal.
- Los demás documentos aparecen como “relacionados”, sin sumar nuevamente el monto.
- Si no hay presupuesto, se usa el lead activo más reciente.
- Ganados y perdidos se cuentan como eventos cerrados del período; una cuenta puede cerrar más de una operación real en meses distintos, pero un mismo documento nunca se duplica.

### Deduplificación de cierres

Cuando un lead convertido y un presupuesto aceptado representan el mismo cierre, el presupuesto o la venta vinculada domina y la conversión del lead no se cuenta como una segunda oportunidad ganada. La coincidencia se resuelve por `converted_client_id`/`client_id` y período. Un lead convertido solo se cuenta por sí mismo cuando no existe un presupuesto aceptado ni una venta real que represente ese mismo cierre.

## Valor comercial

- Pipeline abierto: total del presupuesto pendiente principal de cada cuenta.
- Leads sin presupuesto: muestran “Sin monto cotizado” y suman en cantidad, no en pesos.
- Ganado: importe aceptado o venta real vinculada, priorizando la venta cuando exista.
- Perdido: importe del presupuesto rechazado si existe; un lead descartado sin presupuesto no suma monto.

No se calcula pipeline ponderado en esta etapa para evitar probabilidades ficticias.

## Próximo paso y antigüedad

Cada oportunidad muestra:

- cliente o prospecto;
- vendedor responsable;
- origen y documento principal;
- monto, si existe;
- días en la etapa;
- próximo contacto;
- señal de atraso;
- cantidad de documentos relacionados.

El próximo paso se toma de `crm_leads.next_followup`, del último `sales_mission_completions.next_followup_on` o del vencimiento del presupuesto, según corresponda. Nunca se crea otro calendario.

“Días en etapa” es una edad operativa, no una auditoría histórica inventada. Para leads se usa la fecha del último hecho comercial disponible —creación, contacto registrado o cambio trazable— y para presupuestos la creación, aprobación o rechazo según la etapa. Una edición de texto o reprogramación que no cambie el hecho comercial no debe reiniciar esa edad. Si un registro histórico no permite conocer el cambio con precisión, la interfaz muestra “Antigüedad aproximada” y no crea datos retroactivos.

## Acciones

Las acciones reutilizan flujos existentes:

- **Contactar / reprogramar**: registra actividad y próxima fecha en lead o misión.
- **Presupuestar**: abre el presupuestador con el prospecto o cliente precargado cuando sea posible.
- **Abrir presupuesto**: abre el documento real.
- **Cerrar como perdido**: usa descarte de lead o rechazo del presupuesto, dejando motivo trazable.
- **Abrir cliente**: abre Ficha 360 cuando existe cliente.

No se incluye “Marcar ganado”. La oportunidad se gana al aceptar/convertir/registrar el hecho real.

Para presupuestos, cerrar como perdido actualiza `quotes.status` a `rechazada`; `sales_mission_completions` puede guardar el motivo y detener seguimientos, pero no reemplaza el estado comercial del documento.

## Métricas y conversión

La cabecera del Embudo muestra para el período seleccionado:

- oportunidades abiertas;
- monto abierto cotizado;
- ganadas y monto ganado;
- perdidas y monto perdido;
- conversión de presupuestos resueltos: `aceptados / (aceptados + rechazados)`;
- conversión de leads resueltos: `convertidos / (convertidos + descartados)`.

Los casos todavía abiertos no entran en el denominador de conversión. Si no hay casos resueltos, se muestra “Sin base suficiente”, no `0 %`.

Las conversiones son por **cierres ocurridos en el período**: un lead creado en noviembre y convertido en diciembre integra diciembre. No se usa una cohorte por fecha de alta en este paquete, porque el objetivo mensual es medir resoluciones comerciales reales del período.

Filtros:

- período para Ganado, Perdido y conversiones;
- vendedor, solo para usuarios con acceso global;
- origen;
- etapa;
- búsqueda por cliente, prospecto o número de presupuesto.

El período inicial es el mes actual. El pipeline abierto siempre refleja el estado actual; el período afecta únicamente cierres y métricas históricas.

## Responsable comercial

La atribución visible y los filtros usan una única precedencia:

1. vendedor propio del cliente, cuando ya existe cliente;
2. vendedor asignado al lead, mientras sea prospecto;
3. vendedor del presupuesto o su creador, si el documento no tiene cliente ni lead identificable.

El vendedor “a cargo” de mantenimiento no reemplaza al vendedor propio como dueño del cierre. Los permisos siguen las reglas existentes de acceso; esta precedencia no concede visibilidad adicional.

## Presentación

### Escritorio

- Cabecera de métricas.
- Barra de filtros.
- Embudo horizontal con seis etapas, cantidad y monto.
- Debajo, listado resolutivo de la etapa seleccionada.

### Móvil

- Métricas en carrusel o grilla de dos columnas.
- Selector de etapa compacto.
- Oportunidades en tarjetas verticales, sin tabla horizontal ni desplazamiento lateral obligatorio.

Los contadores vacíos muestran “Al día” y siguen siendo clickeables para explicar su origen.

## Datos y arquitectura

- Crear un módulo de dominio puro para identidad, deduplicación, clasificación, totales y conversiones.
- Crear una consulta de lectura específica del pipeline; no reutilizar únicamente los buckets recortados de `getVendorQuotes`, porque el embudo necesita estados cerrados y fechas del período.
- Reutilizar permisos y candidatos de vendedor de `crm`, `leads` y presupuestos.
- Reutilizar acciones actuales para cambiar hechos de negocio.
- Evitar una tabla nueva de etapas. Solo se admite persistencia adicional si es necesaria para un motivo de pérdida que hoy no tenga destino trazable; debe vincularse al documento original, no crear una oportunidad paralela.

## Rendimiento y consistencia

- Resolver la vista con consultas agregadas y conjuntos acotados por empresa/vendedor.
- Evitar una consulta por tarjeta.
- No cachear acciones o próximos pasos sensibles; las agregaciones pueden usar el mecanismo corto ya existente si no rompe actualización inmediata.
- Toda consulta debe filtrar por `empresa_id` y aplicar los mismos límites de acceso que las pantallas fuente.
- La pantalla debe tolerar datos históricos incompletos sin fallar: muestra el documento con la mejor identidad disponible.

## Validación

- Pruebas puras de clasificación y deduplicación.
- Pruebas de no duplicar lead + presupuesto de una misma cuenta.
- Pruebas de monto abierto usando solo el documento principal.
- Pruebas de conversiones con denominador resuelto y estado sin base.
- Pruebas de permisos por vendedor y acceso global.
- Pruebas de navegación y acciones hacia los orígenes reales.
- Prueba responsive de estructura móvil sin tabla horizontal.
- Suite completa, lint y build de producción antes de publicar.

## Decisiones dejadas al constructor

- Nombre exacto de helpers, componentes y archivos internos.
- Uso de SQL directo o composición de consultas existentes, siempre que se mantengan permisos y no haya N+1.
- Detalle visual fino dentro de la estética actual de Starlim.

