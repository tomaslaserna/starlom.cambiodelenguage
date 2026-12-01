# Eliminación de recontactos de clientes — Diseño

## Intención

Permitir que un operador quite una misión de Recompra o Reactivación cuando ya no corresponde, sin borrar al cliente ni perder la capacidad del Motor de ventas de detectar una futura caída de consumo.

## Comportamiento aprobado

- Las misiones de cliente muestran un menú `…` con WhatsApp, Ficha 360° y Eliminar recontacto.
- Eliminar recontacto exige uno de dos motivos: `El cliente ya nos compra` o `El cliente rechazó el servicio`.
- `El cliente ya nos compra` cierra solamente el ciclo actual. La próxima revisión se calcula con el promedio histórico de días entre compras, con un mínimo de 7 y un máximo de 90 días. Si luego vuelve a quedar fuera de ritmo, el Motor genera una nueva misión.
- `El cliente rechazó el servicio` excluye el recontacto automático de forma permanente. Una rehabilitación manual futura queda fuera de este cambio.
- La acción es auditable: conserva empresa, operador, cliente, fecha y motivo. No elimina clientes, ventas ni actividad comercial.
- La eliminación se aplica a misiones `cliente`; presupuestos, prospectos y listas mantienen su resolución actual.

## Enfoques considerados

1. **Borrado permanente:** simple, pero destruye trazabilidad y puede perder clientes recuperables.
2. **Pausa fija de 30 días:** conserva el cliente, pero ignora si compra semanal, mensual o trimestralmente.
3. **Cierre auditable por ciclo de compra — elegido:** registra el motivo y usa el ritmo real del cliente para decidir cuándo puede reaparecer.

## Arquitectura

Se amplía el historial append-only `sales_mission_completions` con una resolución explícita: `completed`, `already_customer` o `service_rejected`. Las resoluciones de cliente se leen a nivel empresa para que dos operadores no reciban la misma misión eliminada.

El dominio calcula la próxima revisión de `already_customer` desde las compras entregadas del cliente. El constructor de misiones aplica estas reglas:

- `service_rejected`: nunca mostrar.
- `already_customer` sin compra posterior: ocultar hasta la fecha calculada y luego volver a evaluar.
- cualquier resolución de cliente con una compra posterior: el cierre anterior queda consumido; cuando el cliente vuelva a ingresar en `contactar`, `riesgo` o `perdido`, la misión puede aparecer otra vez.

La interfaz usa un único diálogo por tarjeta para confirmar el motivo. WhatsApp y Ficha 360° se concentran dentro del menú `…` solamente en misiones de cliente.

## Restricciones y seguridad

- Solo usuarios con permiso `crm.ver` pueden ejecutar la acción.
- Se valida que la misión sea `client-<UUID>` y que el operador tenga acceso al cliente.
- El servidor calcula la fecha; no confía en una fecha enviada desde el navegador.
- La migración mantiene compatibilidad con registros existentes mediante `resolution = 'completed'` por defecto.

## Criterios de aceptación

- El menú `…` funciona por teclado y muestra las tres acciones solicitadas.
- El motivo es obligatorio y no puede alterarse con valores arbitrarios.
- “Ya nos compra” desaparece inmediatamente, vuelve después de un ciclo si no hubo compra y puede volver a aparecer tras una compra seguida de una nueva caída.
- “Rechazó el servicio” no vuelve a aparecer automáticamente.
- La decisión de un operador se respeta para los demás operadores de la empresa.
- Las misiones que no son de cliente no cambian su comportamiento.
