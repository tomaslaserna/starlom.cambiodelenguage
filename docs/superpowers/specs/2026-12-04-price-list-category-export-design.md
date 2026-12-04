# Exportación de listas de precios por rubro

## Intención

Permitir que un vendedor descargue una lista de precios completa o limitada a uno o varios rubros, para enviar al cliente únicamente el catálogo relevante y evitar documentos innecesariamente largos.

## Diseño aprobado

- El formulario de exportación obtiene los rubros vigentes desde los productos activos de la empresa.
- “Catálogo completo” permanece seleccionado por defecto.
- El usuario puede seleccionar uno o varios rubros; al elegir rubros concretos deja de aplicarse el catálogo completo.
- La selección convive con los filtros actuales de stock, agrupación, vigencia y destinatario.
- El PDF filtra por coincidencia exacta de categoría, informa los rubros incluidos en su encabezado y usa un nombre de archivo identificable.
- Si la selección no produce productos con precio, la descarga debe responder con un error claro en vez de generar un PDF vacío.
- Los futuros rubros aparecerán automáticamente sin cambios de código.

## Enfoques considerados

1. **Rubros fijos:** simple, pero obliga a publicar código ante cada rubro nuevo.
2. **Filtro de texto actual:** flexible, pero ambiguo y poco práctico para vendedores.
3. **Selección dinámica desde productos activos (elegido):** mantiene el formulario claro, admite combinaciones y escala con el catálogo.

## Fuera de alcance

- No se modifica la clasificación de productos.
- No se alteran precios, márgenes ni impuestos.
- No se crean nuevas tablas ni categorías paralelas.

