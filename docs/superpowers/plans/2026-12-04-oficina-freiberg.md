# Oficina Freiberg — implementation plan

Goal: Incorporar la compra recibida y la política comercial solicitada por Augusto.

Spec: solicitud explícita del chat de 04/12/2026. OFI, factor ancla 1,5, mismo precio en todas las listas y 10% por presentación cerrada. Registrar las facturas y pagos autorizados. Separar artículos de uso interno. Tecnología solo catálogo a solicitud.

Architecture: conservar movimientos históricos; archivar librería anterior con ajuste trazable. Altas OFI con unidad de venta explícita y presentación cerrada verificada. Reutilizar precios y cálculo de presentaciones de pedidos. Facturas conciliadas con IVA y percepción identificados; pago e imputación de tesorería únicos.

Tech stack: Next.js/TypeScript/Postgres, catálogo y flyer PDF con fotos oficiales.

## Tareas
- [x] Extraer y conciliar 40 renglones (39 comerciales, 1 interno).
- [x] Completar proveedor y confirmar origen efectivo y uso del soporte.
- [x] Verificar códigos/fotos/presentaciones; no inventar equivalencias.
- [x] Probar descuento OFI en todas las listas y bloques completos, manteniendo regla anterior para otros rubros.
- [x] Aplicar política en servidor y pantalla; configurar márgenes OFI iguales.
- [x] Auditar y ejecutar altas, archivo previo, ingreso y pago sin duplicados.
- [x] Generar catálogo y flyer; renderizar e inspeccionar cada página.
- [ ] Revisión final, pruebas relevantes y publicación.

## Decisiones
El factor 1,5 es costo neto ×1,5; no es margen bruto del 50%. IVA y percepciones no se confunden con costo unitario ni se omiten del pago. No se borran ventas ni comprobantes históricos. Productos de higiene/embalaje y broches de ropa quedan fuera del archivo de librería.

Escritura se vende por unidad; folios y sobres por presentación comercial cerrada. El atributo `unit` distingue PAQUETE/CAJA de UNIDAD; los paquetes ya cerrados pueden tener presentación de una unidad comercial. Al editar OFI se recalcula el precio base vigente y el descuento por cantidad, evitando reutilizar un promedio previamente descontado. Los demás rubros conservan su política anterior.

La compra se normaliza a unidades de stock; costo de compra a seis decimales permite conciliar renglones facturados por caja. Los datos operativos originales se conservan en auditoría, fuera del código y de los recursos públicos.

Validación: suite principal, pruebas de presentaciones, prueba SQL real con dos empresas y listas distintas, regresión de edición de presupuesto con cantidades 49/50/51, TypeScript, lint y build. Revisión independiente completada; corrigió edición de descuentos, redondeo de subtotal en tienda y conversión de unidades de compra.
