# Diseño: asignación y transferencia de prospectos

## Intención

Convertir la Base de Prospectos compartida en una herramienta coordinada: los vendedores pueden tomar prospectos sin asignar, trabajar una cartera propia y transferirla a otro vendedor sin que dos personas contacten al mismo prospecto por accidente.

## Objetivos

- Permitir asignar cualquier prospecto visible a un vendedor activo puntual.
- Asignar automáticamente al vendedor que registra el primer contacto cuando el prospecto todavía no tiene dueño.
- Mantener la asignación entre rondas de contacto.
- Permitir que el propietario actual y administración transfieran el prospecto.
- Mostrar propietario y ofrecer filtros: Todos, Mis prospectos, Sin asignar y Por vendedor.
- Auditar cada asignación o transferencia con vendedor anterior, vendedor nuevo, actor y fecha.
- Evitar que un vendedor distinto del propietario se apropie o contacte accidentalmente un prospecto ya asignado.

## No objetivos

- No convertir un prospecto en cliente automáticamente.
- No cambiar la lógica que reúne clientes inactivos, leads, presupuestos y checkouts en una única base.
- No ocultar por completo los prospectos asignados a otros vendedores: el equipo puede verlos para coordinarse.
- No modificar las reglas de comisiones ni la propiedad comercial de clientes ya creados.

## Restricciones

- La identidad del prospecto sigue siendo el `sourceKey` canónico producido por la fusión de fuentes.
- La asignación debe ser tenant-safe mediante `empresa_id` y conservar las políticas RLS existentes.
- Dos vendedores pueden intentar tomar el mismo prospecto simultáneamente; la primera asignación confirmada debe ganar de forma atómica.
- Sólo se pueden seleccionar integrantes activos de la empresa.
- Las operaciones requieren acceso al CRM y validación en servidor; la interfaz no es una barrera de seguridad.

## Enfoques considerados

### 1. Estado persistente del prospecto — elegido

Agregar la asignación actual a `crm_prospect_states` y un historial auditable de cambios. La propiedad sobrevive a las rondas y usa el mismo registro canónico que notas y exclusiones. El primer contacto reclama el prospecto sólo si sigue sin asignar.

### 2. Inferir propiedad desde el último contacto

Evita columnas nuevas, pero la propiedad quedaría ligada a una ronda, se perdería al abrir la siguiente y una transferencia no tendría una representación clara. Se descartó.

### 3. Tabla independiente para el estado actual

Es flexible, pero duplica la relación empresa/prospecto que ya representa `crm_prospect_states`. Sólo el historial merece una tabla separada. Se descartó para mantener el modelo compacto.

## Modelo de datos

`crm_prospect_states` incorporará:

- `assigned_seller_id uuid NULL`
- `assigned_seller_name text NOT NULL DEFAULT ''`
- `assigned_at timestamptz NULL`
- `assigned_by uuid NULL`

Una tabla `crm_prospect_assignment_events` registrará:

- empresa y clave canónica del prospecto;
- vendedor anterior y nuevo;
- actor que realizó el cambio;
- tipo `claimed`, `assigned` o `transferred`;
- fecha.

La tabla tendrá RLS por tenant, permisos únicamente para `starlim_app` e índices por empresa, vendedor y fecha.

## Reglas de negocio

1. Un prospecto sin asignar puede asignarse manualmente a cualquier vendedor activo.
2. Al marcarlo como contactado, si sigue sin asignar, se asigna al actor dentro de la misma transacción.
3. Si ya tiene propietario, sólo ese propietario o un usuario con acceso administrativo a todas las comisiones/clientes puede transferirlo.
4. Un vendedor distinto del propietario no puede marcarlo como contactado; recibe un mensaje indicando quién lo tiene asignado.
5. La transferencia no borra el contacto, las notas ni el historial.
6. El propietario actual puede transferirlo a otro vendedor activo. Administración puede corregir cualquier asignación.
7. Un conflicto simultáneo no pisa al ganador: la actualización condicional falla con un mensaje legible y se recarga la base.
8. Abrir WhatsApp reclama primero el prospecto si está sin asignar y recién después abre el chat. Esta acción reserva el prospecto, pero no lo marca como contactado.
9. Cuando varias fuentes se fusionan, prevalece la asignación más reciente. Una transferencia actualiza en conjunto todas las claves de origen del prospecto fusionado.
10. Al desplegar la función, los prospectos con contactos históricos se asignan al vendedor del contacto más reciente y se registra el alta inicial en auditoría.
11. El selector de destino incluye únicamente integrantes activos que efectivamente tienen acceso `crm.ver`.

## Interfaz

La cabecera de Base de Prospectos conservará búsqueda, rubro y estado de contacto, y agregará un filtro de asignación:

- Todos
- Mis prospectos
- Sin asignar
- nombre de cada vendedor activo

Cada fila mostrará una etiqueta `Sin asignar` o `Asignado a …`. En “Observaciones y acciones” habrá un selector `Transferir a` con los vendedores activos y acceso al CRM. La casilla Contactado quedará deshabilitada para usuarios que no sean el propietario cuando el prospecto ya esté asignado.

Al marcar Contactado sobre un prospecto sin asignar, la interfaz se actualizará mostrando al actor como propietario.

El acceso a WhatsApp se convertirá en `Tomar y abrir WhatsApp`: ejecutará el reclamo atómico y, sólo si tiene éxito, abrirá el chat. Si otro vendedor acaba de tomarlo, se informará el propietario actual sin abrir WhatsApp.

## Seguridad y permisos

- Lectura: usuarios actuales de Base de Prospectos.
- Reclamo automático: cualquier usuario con `crm.ver` que registra el primer contacto.
- Transferencia: propietario actual o usuario con permiso global administrativo.
- Vendedor destino: miembro activo de la misma empresa con permiso efectivo `crm.ver`.
- Todas las consultas y escrituras incluyen `empresa_id` y pasan por el contexto de empresa.

## Verificación

- Pruebas de dominio para reclamo, conflicto y transferencia autorizada/no autorizada.
- Pruebas SQL/migración para RLS, claves foráneas, índices y auditoría.
- Pruebas de acciones de servidor y validación de vendedor activo.
- Pruebas de interfaz para filtros, propietario visible y selector de transferencia.
- Compilación, lint y suite relevante del Motor de Ventas.
