# Motor de ventas “Inbox cero” — diseño

## Intención

Transformar los cuatro indicadores del Motor de ventas en bandejas de trabajo explicables y accionables. El objetivo es que cada vendedor sienta la necesidad operativa de llevarlas a cero, evitando que presupuestos, leads, recontactos o clientes en riesgo queden olvidados.

## Objetivos

- Cada indicador es clickeable y abre exactamente los registros que componen su número.
- Cada fila identifica su fuente, explica por qué aparece y conserva los accesos a la ficha o WhatsApp.
- Resolver una misión la elimina de todas las bandejas relacionadas y actualiza los conteos.
- El estado cero se muestra positivamente como “Al día”, sin alertas vacías.
- Se conserva el flujo vigente de resolución: marcar realizada, registrar la próxima fecha y guardar; para recontactos también se conservan las razones de eliminación.
- Las pestañas Presupuestos, Base prospectos, Recompra y Reactivación siguen disponibles.

## No objetivos

- No crear un segundo sistema de misiones ni tablas nuevas.
- No convertir el simple clic de una casilla en un cierre comercial sin trazabilidad.
- No cambiar las reglas que determinan cuándo un lead, presupuesto o cliente debe aparecer.

## Enfoques considerados

1. **Bandeja integrada bajo los indicadores (elegido):** reutiliza las misiones actuales, permite listas largas y mantiene todo en una sola pantalla.
2. **Modal por indicador:** compacto, pero incómodo para decenas de elementos.
3. **Página independiente por indicador:** escalable, pero fragmenta el trabajo y debilita el efecto de “llevar todo a cero”.

## Comportamiento

- `Prioridad inmediata`: misiones con urgencia `ahora`, sin importar su fuente.
- `Recontactos sugeridos`: misiones de tipo lead, cliente o lista enviada.
- `Presupuestos accionables`: misiones de tipo presupuesto.
- `Cartera en observación`: misiones de clientes clasificadas como riesgo o perdido; no incluye el contacto preventivo normal.
- Al seleccionar un indicador se resalta y la bandeja muestra solo su composición, cruzando pestañas cuando corresponda.
- Cada fila muestra una insignia de origen y conserva motivo, detalle y acción.
- Al completar y guardar, la revalidación existente recalcula todas las bandejas.
- Un indicador en cero permanece visible como control satisfactorio, con tono verde y texto “Al día”.

## Restricciones

- Mantener permisos, alcance por empresa y vendedor actuales.
- Reutilizar `completeSalesMissionAction` y `dismissCustomerRecontactAction`.
- Mantener diseño adaptable a escritorio y móvil.
- No agregar dependencias.

