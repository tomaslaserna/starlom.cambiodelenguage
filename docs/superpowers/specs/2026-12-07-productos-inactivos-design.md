# Diseño: productos inactivos y revisión de artículos sin historial

## Objetivo

Permitir retirar temporalmente productos del catálogo comercial sin borrar información, revisar por separado los artículos inactivos y reactivarlos de forma manual o automática al recibir stock.

## Alcance

- La ficha de producto de Precios permitirá marcar un producto como inactivo.
- Un producto inactivo no se mostrará en tienda, portal de clientes, listas de precios ni selectores comerciales de pedidos y presupuestos.
- En `/prices`, junto a `Nuevo producto`, habrá un botón `Inactivos`.
- La pantalla de inactivos permitirá buscar, abrir la ficha y reactivar manualmente.
- Los productos inactivos sí podrán encontrarse en flujos de entrada de stock, claramente identificados como `Inactivo`.
- Una entrada positiva de stock (`entrada_compra` o `ajuste_positivo`) reactivará el producto dentro de la misma transacción.
- La acción manual y la reactivación automática quedarán registradas en auditoría.

## Comportamiento de la ficha

### Producto activo

- Acción secundaria: `Dejar inactivo`.
- Confirmación explícita antes de guardar.
- No modifica stock, costo, precios ni historial.

### Producto inactivo

- La ficha permanece accesible desde `Inactivos`.
- Acción principal: `Reactivar producto`.
- Mantiene todos sus datos e historial.

## Reglas de visualización

| Contexto | Activos | Inactivos |
| --- | --- | --- |
| Tienda y portal | Sí | No |
| Pedidos y presupuestos | Sí | No |
| Listas de precios para clientes | Sí | No |
| Precios > listado principal | Sí | No |
| Precios > Inactivos | No | Sí |
| Entrada manual o recepción de stock | Sí | Sí, con etiqueta |

## Reactivación automática

La reactivación se ejecutará al confirmar un movimiento positivo de stock, no al comenzar a cargar el formulario. Así se evita reactivar productos por intentos cancelados o fallidos.

La implementación debe cubrir todas las rutas de ingreso: recepción de compras, ajustes positivos e importaciones de stock. La operación será idempotente: si el producto ya está activo, no cambia nada.

## Auditoría

Se registrarán:

- usuario que inactivó o reactivó manualmente;
- fecha y motivo de la acción;
- reactivación automática, usuario que registró el ingreso y movimiento que la originó.

## Artículos sin historial al 7 de diciembre de 2026

El criterio excluye configuración de listas de precios y exige ausencia total de ventas, compras, presupuestos, movimientos de stock, remitos, ofertas y sugerencias.

Se encontraron 28 productos activos. Ninguno será eliminado durante esta etapa; primero se revisarán con el usuario.

## Fuera de alcance

- Eliminación física inmediata de productos.
- Eliminación masiva sin selección y confirmación posterior.
- Reutilización de códigos de productos eliminados.

## Criterios de aceptación

1. Inactivar un producto lo oculta de todos los canales comerciales sin alterar su historial.
2. `Inactivos` lista únicamente productos inactivos y permite reactivarlos.
3. Los flujos de entrada pueden seleccionar un inactivo.
4. Una entrada positiva confirmada lo reactiva automáticamente.
5. Una salida, un movimiento nulo o un formulario cancelado no lo reactiva.
6. Todas las acciones quedan auditadas.
