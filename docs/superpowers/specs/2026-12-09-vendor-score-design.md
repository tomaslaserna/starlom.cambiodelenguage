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
- El componente se normaliza contra un objetivo versionado: `captación = min(100, 100 × altas / objetivo)`.
- El objetivo inicial es el percentil 75 de altas por vendedor en ventanas trimestrales cerradas durante los últimos 12 meses, redondeado hacia arriba y con piso de 2. Sólo participan vendedores activos y ventanas con al menos 60 días de membresía.
- Si hay menos de seis observaciones vendedor-ventana confiables, el objetivo provisional es 2 para toda la empresa y la interfaz lo informa.
- Cero altas es desempeño real igual a cero cuando el vendedor tuvo al menos 60 días activos dentro de la ventana. Antes de ese mínimo el componente no es medible.

### Reactivación — 20 puntos

- 60 a 89 días completos desde la compra anterior: reactivación comercial para score, sin comisión por reactivación.
- 90 días completos o más: reactivación para score y potencialmente para comisión, siempre que el vendedor propio haya sido transferido antes de la venta y cumpla las demás reglas de comisión.
- Una reactivación de 60 a 89 días aporta 0,5 unidades; una de 90 días o más aporta 1 unidad. Así se reconoce el esfuerzo sin igualar una recuperación más profunda.
- `reactivación = min(100, 100 × unidades ponderadas / objetivo)`. El objetivo se obtiene con el mismo percentil, población, período y piso 2 definidos para Captación; ante historia insuficiente también usa 2.
- Cero reactivaciones es desempeño real igual a cero después de 90 días activos. Antes de ese mínimo el componente no es medible.
- El vendedor acreditado es quien figura en el evento de reactivación/transferencia antes de la venta, no quien carga el pedido.
- La misma venta no suma además como captación.

### Desarrollo de cartera — 30 puntos

- Incluye clientes propios y clientes asignados desde su fecha efectiva de asignación.
- Excluye clientes captados o reactivados durante la ventana actual para no premiar dos veces el mismo primer movimiento; entran en desarrollo desde la ventana siguiente.
- Compara ventas netas de devoluciones y notas, no importes brutos sin ajustar.
- Sólo es elegible un cliente cuya asignación efectiva comenzó antes del inicio de la ventana base y que tiene venta neta positiva en esa base. No se prorratean asignaciones intermedias: se espera a disponer de dos ventanas completas comparables.
- Cada cliente se compara contra su propio período anterior. La evolución se calcula sobre importes netos comercialmente comparables.
- Para productos vendidos en ambas ventanas se calcula un precio unitario neto promedio de la ventana base y se valorizan las cantidades actuales a esos precios base. Esto conserva cambios de volumen y mix sin premiar aumentos nominales de precio.
- Dos líneas son comparables cuando comparten `product_id` y unidad/presentación congelada. No se fusionan nombres parecidos ni SKUs distintos automáticamente.
- La comparación ajustada se usa cuando los productos comparables representan al menos 70% del neto de cada ventana. Cobertura parcial inferior usa crecimiento neto nominal, se marca `estimado` y el resultado por cliente queda limitado entre 25 y 75 puntos.
- Para cada cliente: `crecimiento = actual_ajustado / base_ajustada - 1`, limitado entre -50% y +50%; `score_cliente = 50 + 100 × crecimiento`. Así -50% da 0, crecimiento plano da 50 y +50% da 100.
- Los scores de clientes se promedian ponderados por su venta neta base. Antes de promediar, el peso de cada cliente se limita al 20% y los pesos se renormalizan; la misma regla limita simétricamente crecimiento y contracción.
- El componente es medible con al menos tres clientes comparables que hayan completado ambas ventanas. Con menos clientes no se interpreta una cartera pequeña como mal desempeño.

### Cobranza — 25 puntos

- Usa únicamente remitos/ventas cuyo vencimiento y cobro ocurren después de que el vendedor tomó la cartera.
- Cada porción aplicada de un pago registrado aporta `max(fecha_pago - vencimiento, 0)` días. Cada saldo vencido abierto aporta `max(hoy - vencimiento, 0)` días. Ambos se ponderan por el importe de esa porción; los pagos parciales quedan así divididos entre parte pagada y parte abierta.
- La deuda aún no vencida se excluye del numerador y denominador, por lo que no penaliza ni mejora.
- `atraso_promedio = suma(importe × días_atraso) / suma(importes)` y `cobranza = 100 × (1 - min(atraso_promedio, 30) / 30)`. Pago en fecha o anticipado da 100; 30 días o más da 0.
- Pagos anulados, pendientes de aprobación y E-cheqs todavía no cobrados no cuentan como cobro realizado.
- Saldo a favor sin imputar no mejora la score hasta estar aplicado a una venta.
- El componente es medible con al menos tres documentos vencidos pertenecientes a dos clientes. Sin ese mínimo se muestra el dato observado, pero no se incorpora al total consolidado.

## Política, metas y estados de datos

La ponderación, los umbrales de reactivación, el atraso máximo y los objetivos de captación/reactivación viven en una política versionada por empresa. Una nueva política sólo afecta períodos futuros.

Estados visibles:

- Score consolidada: hay información suficiente en los cuatro componentes.
- Score provisional: falta historia en uno o más componentes; el total se calcula redistribuyendo sólo el peso disponible y se identifica claramente.
- Sin datos suficientes: no hay al menos dos componentes medibles. No se muestra cero, porque cero implicaría desempeño malo y no ausencia de evidencia.

La redistribución provisional conserva proporciones: `score = suma(score_componente × peso) / suma(pesos medibles)`. Un componente medible sin eventos vale cero; uno no medible queda fuera del denominador.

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

La atribución usa dos mecanismos distintos:

- Comisión: exige que la transferencia de vendedor propio sea estrictamente anterior al timestamp de entrega y que se cumpla el umbral de 90 días. Un cambio posterior nunca crea comisión retroactiva.
- Score: un evento de reactivación puede vincular explícitamente la venta que lo prueba. Ese vínculo acredita la reactivación aunque la corrección administrativa se registre después; no altera comisión ni propiedad histórica previa.

Si transferencia y entrega comparten fecha pero no timestamp confiable, la transferencia no habilita comisión para esa venta. Esta regla conservadora evita pagos retroactivos ambiguos.

Al registrar una venta, el sistema puede sugerir que el cliente está en ventana de reactivación. Antes de confirmar, debe mostrar:

> Este cliente lleva 76 días sin comprar. La operación contará como reactivación para la score, pero no genera comisión por reactivación. Confirmá el vendedor propio antes de entregar.

Con 90 días o más, el aviso indica que puede generar comisión si se transfiere el vendedor propio antes de la entrega.

## Caso La Criolla

- Compra anterior: 24/09/2026, P-0158.
- Nueva compra: 09/12/2026, P-0382.
- Separación: 76 días completos de calendario comercial.
- Resultado: cuenta como reactivación positiva para la score de Francisco Valdes, pero no genera comisión retroactiva porque no superó 90 días.
- Corrección operativa: registrar para Francisco Valdes un evento de reactivación score vinculado a P-0382 y transferirle el vendedor propio inmediatamente después de esa venta. La transferencia rige hacia adelante; P-0382 queda como evento de score, no como comisión.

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

Cada snapshot se identifica por empresa, vendedor, fecha de corte y versión. La versión oficial es la más reciente no supersedida; una corrección inserta otra fila y marca `superseded_at` en la anterior. La evolución normal consume sólo versiones oficiales, mientras auditoría conserva todas.

## Inicio y backfill

- Se crean eventos iniciales para los vendedores propios y asignados vigentes con fecha 01/12/2026, que es el inicio confiable del nuevo modelo de identidad comercial.
- Sólo se retrocede esa fecha cuando existe un evento explícito y auditable anterior; los textos históricos de vendedor o el usuario que cargó una venta no bastan por sí solos.
- Los snapshots oficiales comienzan en diciembre de 2026. No se fabrican doce meses históricos con atribuciones dudosas.
- Durante la maduración, la pantalla muestra score provisional o sin datos suficientes según las reglas anteriores. La evolución se completa mes a mes.
- Los objetivos iniciales pueden usar historia agregada de ventas para fijar una exigencia común, pero esa historia no se presenta como score individual oficial.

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
