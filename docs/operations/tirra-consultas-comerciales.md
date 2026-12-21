# LA TIRRA · Cobranzas y precios del pedido

El chat del ERP resuelve dos consultas de lectura con la empresa, los permisos y la cartera del operador. Estas consultas no registran pedidos, cobros ni cambios de precios.

## Cobranzas por vencimiento

«¿Qué debería cobrar antes de enero?» consulta los saldos abiertos hasta el 31 de diciembre inclusive. Incluye los atrasos anteriores. Si se indica un intervalo explícito, ambos extremos son inclusivos. La fecha de referencia es la fecha local argentina. Son saldos abiertos al momento de consultar y no una reconstrucción histórica del saldo a otra fecha.

`getReceivables` requiere lectura de cobranzas. Comparte con Cuentas corrientes las imputaciones por venta, el cálculo de vencimientos y el reparto de créditos desde el débito más antiguo cuando las ventas abiertas no explican el saldo. Primero se aplican los pagos y luego se filtran las fechas. El tablero semanal del vendedor usa el mismo cálculo.

El total comprende todos los clientes accesibles del período. El detalle devuelve hasta 15 por página. Para continuar se usa `nextOffset` sin sumar otra vez el total. La fecha indicada por cliente es su primer vencimiento en el intervalo. Un cliente puede tener importes que vencen en días distintos.

## Precio para el cliente

«Ponele los precios para el cliente así copio y pego» retoma el pedido de la conversación. `getCustomerProductPattern` identifica los productos habituales y las preferencias. `getCustomerOrderPrices` requiere acceso a Cargar pedido y lee los precios activos de ese formulario. Aplica la lista asignada al cliente y las reglas de presentación, sin descuentos manuales. El IVA se calcula según el comprobante habitual configurado en el ERP.

Se conserva la cantidad pedida. El precio unitario corresponde a la unidad del ERP. Un artículo ya envasado se cuenta una sola vez. Si falta la equivalencia del pack se informa el precio por unidad sin multiplicarlo. Las variantes ambiguas, artículos inactivos, medidas inexistentes y precios faltantes requieren aclaración. El subtotal parcial cubre solo los renglones resueltos. El total final exige todos los renglones y un comprobante válido. Revisar el borrador antes de enviarlo.

## Historial y verificación

El chat guarda solo la nueva pregunta y la respuesta de ese turno. El historial admite hasta 16.000 caracteres por respuesta, con aviso si supera ese límite. La siguiente consulta conserva un contexto acotado a 12 mensajes de hasta 2.500 caracteres cada uno. Una respuesta recortada en ese contexto se marca como tal y no reemplaza el original guardado.

Desde `apps/web`, ejecutar `npm run test:supervisor-evaluation`. Los casos de `scripts/supervisor-commercial.test.mjs` ejercitan las consultas con PostgreSQL local y verifican el guardado del chat con un modelo simulado. No requieren credenciales comerciales.
