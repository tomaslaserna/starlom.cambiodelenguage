# Diseño: score comercial del vendedor

Fecha: 2026-12-09

## Intención

Agregar al Perfil de vendedor una score de 0 a 100 que mida el valor comercial integral aportado por cada vendedor, aunque una acción no genere comisión. La score debe permitir comparar vendedores, detectar fortalezas y debilidades y aportar evidencia para revisiones de desempeño o salariales.

La score no reemplaza la comisión ni debe decidir por sí sola un aumento. Comisión y score responden preguntas diferentes:

- Comisión: cuánto dinero corresponde pagar por ventas elegibles y cobradas.
- Score: qué tan bien capta, recupera, desarrolla y cobra su cartera.

## Objetivos

- Reconocer clientes nuevos cerrados.
- Reconocer clientes recuperados luego de 60 días sin compra, aunque todavía no cumplan los 90 días requeridos para comisión.
- Reconocer crecimiento real de clientes propios y asignados desde que el vendedor tomó la cartera.
- Reconocer cobranza rápida y cumplimiento de plazos.
- Mostrar un total y un desglose explicable, con clientes y operaciones que justifican cada variación.
- Mantener historia mensual estable para poder comparar evolución y fundamentar decisiones futuras.

## No objetivos

- Cambiar las tasas o reglas vigentes de comisión.
- Pagar dinero automáticamente según la score.
- Medir actividad superficial como cantidad de llamadas, mensajes o pedidos cargados.
- Premiar al usuario que carga administrativamente un pedido si no es el responsable comercial.

## Antiobjetivos y riesgos

- No favorecer automáticamente a quien heredó la cartera más grande.
- No permitir que un solo cliente extraordinario domine la score.
- No contar como crecimiento una inflación de precios sin mayor volumen o valor neto comparable.
- No reescribir scores históricos cuando luego cambie el vendedor de un cliente.
- No duplicar mérito entre adquisición, reactivación y crecimiento por la misma venta.
- No castigar a un vendedor por deudas o ventas anteriores a la fecha en que recibió la cartera.

## Enfoques considerados

### 1. Puntos por acción

Sumar puntos fijos por cada alta, reactivación, aumento y cobro. Es fácil de explicar, pero favorece carteras grandes, incentiva fragmentar acciones y se puede manipular. Descartado.

### 2. Score equilibrada móvil de 0 a 100

Medir cuatro componentes sobre ventanas comparables, con límites por cliente, política versionada e historia mensual. Es más robusta y permite explicar tanto el total como sus causas. Elegido por el usuario.

### 3. Objetivos personalizados por vendedor

Asignar metas distintas a cada vendedor. Es flexible, pero dificulta comparar personas y exige mantenimiento manual. Se deja como posible evolución, no como primera versión.

## Modelo elegido

La score total es la suma de cuatro componentes. Cada componente se expresa primero de 0 a 100 y después se pondera:

| Componente | Peso | Qué reconoce |
| --- | ---: | --- |
| Captación | 25 | Clientes sin compras históricas que realizan su primera compra entregada |
| Reactivación | 20 | Clientes que vuelven a comprar luego de 60 o más días completos |
| Desarrollo de cartera | 30 | Crecimiento de consumo de clientes propios o asignados |
| Cobranza | 25 | Rapidez de pago y cumplimiento de vencimientos |

Score total = captación × 0,25 + reactivación × 0,20 + desarrollo × 0,30 + cobranza × 0,25.

El resultado se redondea a un entero entre 0 y 100. La pantalla conserva internamente los decimales para evitar saltos por redondeo.

### Ventanas

- Estado actual: últimos 90 días completos, incluida la fecha actual de Argentina.
- Comparación de desarrollo: los 90 días actuales contra los 90 días inmediatamente anteriores.
- Evolución: cierre mensual congelado con la política que estaba vigente ese mes.
- Una señal sólo cuenta desde la fecha de asignación o toma de propiedad comercial del cliente.

### Captación — 25 puntos

- Cuenta la primera venta entregada y con valor neto positivo de un cliente sin compras anteriores.
- El mérito corresponde al vendedor propio vigente antes de la entrega.
- Devoluciones completas anulan el evento; devoluciones parciales reducen su valor, pero no eliminan el cierre si queda una venta neta positiva.
- El componente se normaliza contra un objetivo versionado. El objetivo inicial se fija con la distribución histórica de vendedores en meses completos y luego queda congelado hasta que administración publique una nueva política.
- Si no existe suficiente historia para establecer el objetivo, se usa un objetivo provisional común para todos y la interfaz lo informa.

### Reactivación — 20 puntos

- 60 a 89 días completos desde la compra anterior: reactivación comercial para score, sin comisión por reactivación.
- 90 días completos o más: reactivación para score y potencialmente para comisión, siempre que el vendedor propio haya sido transferido antes de la venta y cumpla las demás reglas de comisión.
- Una reactivación de 60 a 89 días aporta la mitad del crédito de una reactivación de 90 o más días. Así se reconoce el esfuerzo sin igualar una recuperación más profunda.
- El vendedor acreditado es quien figura en el evento de reactivación/transferencia antes de la venta, no quien carga el pedido.
- La misma venta no suma además como captación.

### Desarrollo de cartera — 30 puntos

- Incluye clientes propios y clientes asignados desde su fecha efectiva de asignación.
- Excluye clientes captados o reactivados durante la ventana actual para no premiar dos veces el mismo primer movimiento; entran en desarrollo desde la ventana siguiente.
- Compara ventas netas de devoluciones y notas, no importes brutos sin ajustar.
- Cada cliente se compara contra su propio período anterior. La evolución se calcula sobre importes netos comercialmente comparables.
- Para reducir el efecto puramente inflacionario, cuando existen cantidades y productos comparables se separa crecimiento de volumen/mix del aumento de precio. Si no puede reconstruirse esa comparación, el cliente se marca como estimado y su aporte se limita.
- Un cliente no puede aportar más del 20% del componente de desarrollo. La caída de un cliente también queda limitada simétricamente.
- Un crecimiento plano deja el componente en una zona media; crecimiento sostenido lo eleva y contracción lo reduce.

### Cobranza — 25 puntos

- Usa únicamente remitos/ventas cuyo vencimiento y cobro ocurren después de que el vendedor tomó la cartera.
- Para pagos registrados calcula días respecto del vencimiento, ponderados por importe aplicado.
- Para deuda vencida abierta calcula atraso hasta hoy; la deuda aún no vencida no penaliza.
- Pago en fecha o anticipado obtiene el máximo. El resultado desciende gradualmente hasta cero a los 30 días de atraso promedio ponderado.
- Pagos anulados, pendientes de aprobación y E-cheqs todavía no cobrados no cuentan como cobro realizado.
- Saldo a favor sin imputar no mejora la score hasta estar aplicado a una venta.

## Política, metas y estados de datos

La ponderación, los umbrales de reactivación, el atraso máximo y los objetivos de captación/reactivación viven en una política versionada por empresa. Una nueva política sólo afecta períodos futuros.

Estados visibles:

- Score consolidada: hay información suficiente en los cuatro componentes.
- Score provisional: falta historia en uno o más componentes; el total se calcula redistribuyendo sólo el peso disponible y se identifica claramente.
- Sin datos suficientes: no hay al menos dos componentes medibles. No se muestra cero, porque cero implicaría desempeño malo y no ausencia de evidencia.

## Atribución e historia de cartera

La tabla `clients` conserva el vendedor propio y el vendedor a cargo actuales, pero no alcanza para reconstruir quién tenía el mérito en el pasado. Se agrega un historial inmutable y auditable de cartera con:

- empresa, cliente y vendedor;
- tipo: alta, asignación, reactivación score, reactivación comisión o transferencia;
- fecha efectiva;
- venta que aporta evidencia, cuando exista;
- actor que registró el cambio;
- vendedor anterior y nuevo;
- motivo y marca de origen automático/manual.

Los cálculos históricos toman este historial y nunca el valor actual retroactivamente. Cambiar hoy el vendedor propio no mueve ventas anteriores, salvo una corrección administrativa explícita y auditada.

Al registrar una venta, el sistema puede sugerir que el cliente está en ventana de reactivación. Antes de confirmar, debe mostrar:

> Este cliente lleva 76 días sin comprar. La operación contará como reactivación para la score, pero no genera comisión por reactivación. Confirmá el vendedor propio antes de entregar.

Con 90 días o más, el aviso indica que puede generar comisión si se transfiere el vendedor propio antes de la entrega.

## Caso La Criolla

- Compra anterior: 24/09/2026, P-0158.
- Nueva compra: 09/12/2026, P-0382.
- Separación: 76 días completos de calendario comercial.
- Resultado: cuenta como reactivación positiva para la score de Francisco Valdes, pero no genera comisión retroactiva porque no superó 90 días.
- Corrección operativa: transferir el vendedor propio de Augusto Finocchietti a Francisco Valdes con fecha efectiva de la reactivación y evidencia P-0382. La transferencia rige hacia adelante; P-0382 queda como evento de score, no como comisión.

## Persistencia

Se agregan estructuras aditivas y reversibles:

- `vendor_score_policies`: pesos, umbrales y objetivos versionados.
- `vendor_portfolio_events`: atribución histórica y evidencia por cliente.
- `vendor_score_snapshots`: score total, componentes, estado de datos, política y fecha de corte.
- `vendor_score_contributions`: detalle auditable por vendedor, cliente, componente, período y venta/evidencia.

Las tablas usan `empresa_id`, RLS y permisos del rol de aplicación. No se exponen al cliente ni al portal.

## Actualización

- La score actual se recalcula de forma idempotente al abrir el perfil cuando el último cálculo esté vencido.
- Un proceso diario genera o actualiza el corte del día.
- Al cerrar cada mes se congela un snapshot mensual; las correcciones posteriores generan una nueva versión auditada, no una edición silenciosa.
- Entregas, devoluciones, pagos, anulaciones, transferencias de cartera y cambios de asignación invalidan únicamente los vendedores/clientes afectados.

## Interfaz

En la cabecera del Perfil de vendedor:

```text
Francisco Valdes                         SCORE 82/100
Comisión cobrable $30.000 / $100.000    ↑ 6 puntos vs. mes anterior

Captación       84   ████████░░
Reactivación    76   ███████░░░
Desarrollo      91   █████████░
Cobranza        73   ███████░░░
```

Debajo se agrega:

- evolución mensual de los últimos 12 meses;
- explicación breve de cada componente;
- principales contribuciones positivas y negativas con cliente, motivo, fecha e importe;
- etiqueta `Provisional` cuando corresponda;
- acceso de administración para comparar vendedores bajo la misma política.

El vendedor sólo ve su perfil. Administración y quienes tengan permiso para ver todas las comisiones pueden seleccionar y comparar vendedores. La score se calcula para todo vendedor activo, aunque no sea elegible para comisión; la elegibilidad para comisión permanece separada.

## Guardas y validación

- Pruebas unitarias de límites de 60, 89, 90 y 91 días.
- Pruebas de atribución antes/después de una transferencia.
- Pruebas de no duplicación entre captación, reactivación y desarrollo.
- Pruebas de pagos parciales, vencidos, anulados y E-cheqs.
- Pruebas de devoluciones totales y parciales.
- Pruebas de aislamiento por empresa y permisos propios/globales.
- Reconciliación de una muestra de vendedores y clientes contra ventas y cuenta corriente reales.

## Decisiones dejadas al constructor

- Nombres exactos de helpers y componentes internos.
- Índices concretos necesarios después de revisar planes de consulta.
- Composición visual fina respetando los componentes actuales del ERP.
- Mecanismo técnico de invalidación, siempre que sea idempotente y no recalcule toda la empresa por cada evento.
