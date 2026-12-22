# Motor de ventas Unified Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar a Motor de ventas un embudo automático que unifique leads y presupuestos, muestre valor y próximo paso, y mida cierres y conversiones reales sin duplicar estados comerciales.

**Architecture:** Un módulo de dominio puro normaliza, agrupa y clasifica señales comerciales obtenidas por una única lectura server-side con los permisos actuales. La ruta `/sales-engine/pipeline` renderiza métricas, etapas y detalle responsive; las mutaciones de pérdida escriben en los documentos fuente y reutilizan el seguimiento existente.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL mediante `pg`, Tailwind CSS, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-22-sales-engine-unified-pipeline-design.md`

## Global Constraints

- No crear una tabla ni un estado paralelo para etapas del embudo.
- Toda lectura debe filtrar por `empresa_id` y respetar el alcance comercial actual.
- Un lead y su presupuesto no pueden contarse como dos oportunidades abiertas.
- Ganado requiere un hecho real; no existe una acción manual “Marcar ganado”.
- El monto abierto usa solo el presupuesto principal por cuenta; leads sin cotización no suman pesos.
- Pipeline abierto es estado actual; Ganado, Perdido y conversiones se acotan al período seleccionado.
- Vendedor propio del cliente domina la atribución; antes de existir cliente domina el vendedor asignado al lead.
- En móvil no debe existir una tabla ni desplazamiento horizontal obligatorio para operar.

## Review Focus

- Un mismo teléfono/correo con lead y varios presupuestos debe producir una sola oportunidad y un solo monto: cubierto en Task 1.
- Datos históricos sin teléfono, correo, fecha de etapa o vendedor deben seguir siendo visibles con identidad y antigüedad aproximadas: cubierto en Tasks 1 y 2.
- Un lead convertido y un presupuesto aceptado del mismo cliente/período no deben duplicar Ganado: cubierto en Task 1.
- Un vendedor no global no puede leer ni modificar oportunidades fuera de su alcance, aunque altere filtros o IDs: cubierto en Tasks 2 y 3.
- Períodos inválidos, ausencia de casos resueltos y montos nulos deben mostrar estados seguros, no porcentajes falsos ni errores: cubierto en Tasks 1, 2 y 4.

---

### Task 1: Dominio del embudo, deduplicación y métricas

**Files:**
- Create: `apps/web/src/lib/sales-pipeline-domain.ts`
- Create: `apps/web/scripts/sales-pipeline-domain.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: filas planas producidas por Task 2, sin dependencias de base de datos.
- Produces: `SalesPipelineStage`, `SalesPipelineSignal`, `SalesPipelineOpportunity`, `SalesPipelineMetrics`, `normalizeOpportunityIdentity(signal)`, `buildSalesPipeline(signals, options)` y `pipelineConversion(accepted, rejected)`.

- [ ] **Step 1: Write the failing domain tests**

Agregar pruebas que exijan:

- precedencia de identidad `clientId > phone > email > name > documentId`;
- presupuesto pendiente más reciente domina al lead y consolida documentos relacionados;
- solo el presupuesto principal suma al monto abierto;
- `nuevo` clasifica `sin_contactar`, `contactado/interesado` clasifican `conversacion`;
- presupuesto pendiente con más de tres días clasifica `presupuestado`, con tres o menos o vencido clasifica `por_definir`;
- aceptado domina conversión del lead equivalente en Ganado;
- rechazado y descartado clasifican Perdido únicamente dentro del período;
- responsable usa vendedor propio, luego lead asignado, luego vendedor/creador del presupuesto;
- señales incompletas usan fallback de documento y `approximateAge: true`;
- conversión sin resueltos devuelve `null`, no cero.

- [ ] **Step 2: Run the domain test and verify it fails**

Run: `cd apps/web && node --test scripts/sales-pipeline-domain.test.mjs`

Expected: FAIL porque `sales-pipeline-domain.ts` no existe.

- [ ] **Step 3: Implement the pure domain API**

En `sales-pipeline-domain.ts` definir:

```ts
export type SalesPipelineStage = "sin_contactar" | "conversacion" | "presupuestado" | "por_definir" | "ganado" | "perdido";
export type SalesPipelineSource = "lead" | "quote" | "sale";
export type SalesPipelineSignal = {
  id: string;
  source: SalesPipelineSource;
  documentId: string;
  documentNumber: string | null;
  clientId: string | null;
  convertedClientId: string | null;
  accountName: string;
  phone: string;
  email: string;
  leadStage: "nuevo" | "contactado" | "interesado" | "convertido" | "descartado" | null;
  quoteStatus: "pendiente" | "aceptada" | "rechazada" | null;
  amount: number | null;
  createdAt: string;
  stageChangedAt: string | null;
  closedAt: string | null;
  nextFollowupOn: string | null;
  clientOwnerId: string | null;
  clientOwnerName: string | null;
  leadSellerId: string | null;
  leadSellerName: string | null;
  documentSellerId: string | null;
  documentSellerName: string | null;
  href: string;
  reliableStageDate: boolean;
};
export type SalesPipelineOpportunity = {
  key: string;
  accountName: string;
  stage: SalesPipelineStage;
  value: number | null;
  responsibleId: string | null;
  responsibleName: string;
  primary: SalesPipelineSignal;
  related: SalesPipelineSignal[];
  ageDays: number | null;
  approximateAge: boolean;
  nextFollowupOn: string | null;
  overdue: boolean;
  customerId: string | null;
  leadId: string | null;
  quoteId: string | null;
};
export type SalesPipelineMetrics = { openCount: number; openAmount: number; wonCount: number; wonAmount: number; lostCount: number; lostAmount: number; quoteConversion: number | null; leadConversion: number | null };
export function normalizeOpportunityIdentity(signal: SalesPipelineSignal): string;
export function pipelineConversion(accepted: number, rejected: number): number | null;
export function buildSalesPipeline(signals: SalesPipelineSignal[], options: { from: string; to: string; today: string }): { opportunities: SalesPipelineOpportunity[]; metrics: SalesPipelineMetrics };
```

Mantener el módulo sin imports `@/` ni acceso a DB para que pueda cargarse directamente desde Node tests.

- [ ] **Step 4: Add the focused npm script and run it**

Agregar `test:sales-pipeline` con el test de dominio inicialmente.

Run: `cd apps/web && npm run test:sales-pipeline`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/sales-pipeline-domain.ts apps/web/scripts/sales-pipeline-domain.test.mjs apps/web/package.json
git commit -m "feat: model unified sales pipeline"
```

### Task 2: Lectura segura y automática de oportunidades

**Files:**
- Create: `apps/web/src/lib/sales-pipeline.ts`
- Create: `apps/web/scripts/sales-pipeline-query.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: `SalesPipelineSignal` y `buildSalesPipeline` de Task 1; `AuthSession`, `queryWithCompanyContext`, `sellerCandidates`, acceso global y utilidades de período existentes.
- Produces: `SalesPipelineFilters`, `SalesPipelineResult`, `normalizeSalesPipelineFilters(input, today)` y `getSalesPipeline(session, filters)`.

- [ ] **Step 1: Write failing filter and query-wiring tests**

Cubrir:

- período por defecto igual al mes local actual;
- rechazo de fechas inválidas, `from > to` y rangos mayores a 366 días;
- vendedor solicitado solo se aplica con acceso global;
- vendedor normal restringe leads, presupuestos y ventas mediante las reglas actuales;
- SQL filtra todas las fuentes por `empresa_id`;
- lectura incluye leads activos y cerrados del período, presupuestos abiertos y cerrados del período, cliente/vendedor propio, último contacto/misión y venta vinculada;
- filas nulas o históricas incompletas se mapean sin lanzar error;
- no se ejecuta una consulta por oportunidad.

- [ ] **Step 2: Run the query test and verify it fails**

Run: `cd apps/web && node --test scripts/sales-pipeline-query.test.mjs`

Expected: FAIL porque `sales-pipeline.ts` no existe.

- [ ] **Step 3: Implement the server reader**

Definir:

```ts
export type SalesPipelineFilters = { from: string; to: string; sellerId?: string; stage?: SalesPipelineStage; source?: SalesPipelineSource; query?: string };
export type SalesPipelineResult = { filters: SalesPipelineFilters; opportunities: SalesPipelineOpportunity[]; metrics: SalesPipelineMetrics; sellers: Array<{ id: string; name: string }> };
export function normalizeSalesPipelineFilters(input: Record<string, string | string[] | undefined>, today?: string): SalesPipelineFilters;
export async function getSalesPipeline(session: AuthSession, filters: SalesPipelineFilters): Promise<SalesPipelineResult>;
```

La consulta puede usar CTEs o varias consultas paralelas acotadas, pero nunca N+1. Debe recuperar timestamps comerciales existentes y marcar antigüedad aproximada cuando no haya evento confiable.

- [ ] **Step 4: Add the query test to `test:sales-pipeline` and run it**

Run: `cd apps/web && npm run test:sales-pipeline`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/sales-pipeline.ts apps/web/scripts/sales-pipeline-query.test.mjs apps/web/package.json
git commit -m "feat: read scoped sales pipeline"
```

### Task 3: Acciones trazables de oportunidad perdida

**Files:**
- Create: `apps/web/src/app/sales-engine/pipeline/actions.ts`
- Create: `apps/web/scripts/sales-pipeline-actions.test.mjs`
- Modify: `apps/web/src/lib/sales-pipeline.ts`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: IDs y alcance de `getSalesPipeline`, `discardLead`, `assertQuoteAccess`, `withCompanyContext` y estados comerciales existentes.
- Produces: `closePipelineLeadAsLostAction(formData)` y `closePipelineQuoteAsLostAction(formData)`; servicios `discardPipelineLead(session, input)` y `rejectPipelineQuote(session, input)`.

- [ ] **Step 1: Write failing action tests**

Exigir que:

- un lead fuera de alcance devuelve 404/403 y no escribe;
- un presupuesto fuera de alcance devuelve 403 y no escribe;
- motivo vacío o mayor a 500 caracteres se rechaza;
- lead perdido termina en `crm_leads.stage = 'descartado'` y registra actividad/motivo;
- presupuesto perdido termina en `quotes.status = 'rechazada'` y registra resolución `service_rejected` vinculada al documento;
- reintentar el cierre es idempotente y no duplica resoluciones;
- nunca existe una acción manual para Ganado.

- [ ] **Step 2: Run the action test and verify it fails**

Run: `cd apps/web && node --test scripts/sales-pipeline-actions.test.mjs`

Expected: FAIL porque las acciones no existen.

- [ ] **Step 3: Implement the loss commands and server actions**

Definir:

```ts
export async function discardPipelineLead(session: AuthSession, input: { leadId: string; reason: string }): Promise<void>;
export async function rejectPipelineQuote(session: AuthSession, input: { quoteId: string; reason: string }): Promise<void>;
export async function closePipelineLeadAsLostAction(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }>;
export async function closePipelineQuoteAsLostAction(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }>;
```

Usar transacción, permisos del documento fuente, `empresa_id`, validación UUID y `revalidatePath("/sales-engine/pipeline")`.

- [ ] **Step 4: Add the action test to `test:sales-pipeline` and run it**

Run: `cd apps/web && npm run test:sales-pipeline`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/sales-engine/pipeline/actions.ts apps/web/src/lib/sales-pipeline.ts apps/web/scripts/sales-pipeline-actions.test.mjs apps/web/package.json
git commit -m "feat: close lost pipeline opportunities"
```

### Task 4: Pantalla de Embudo responsive y resolutiva

**Files:**
- Create: `apps/web/src/app/sales-engine/pipeline/page.tsx`
- Create: `apps/web/src/app/sales-engine/pipeline/sales-pipeline-board.tsx`
- Create: `apps/web/scripts/sales-pipeline-ui.test.mjs`
- Modify: `apps/web/src/lib/navigation.ts`
- Modify: `apps/web/scripts/crm-vendor-wiring.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: `getSalesPipeline`, `SalesPipelineResult` y acciones de Tasks 2 y 3.
- Produces: ruta `/sales-engine/pipeline`, submenú Embudo y componente `SalesPipelineBoard({ data })`.

- [ ] **Step 1: Write failing navigation and UI structure tests**

Exigir:

- orden `Misiones`, `Embudo`, `Vendedores`, `Perfil de vendedor`;
- página protegida por el mismo permiso CRM del Motor;
- cabecera con abiertas, monto abierto, ganadas, perdidas y conversiones;
- cada métrica y etapa selecciona el detalle que la compone;
- filtros de período, vendedor global, origen, etapa y búsqueda viajan por URL;
- conversiones nulas muestran “Sin base suficiente”;
- tarjetas muestran responsable, monto o “Sin monto cotizado”, edad/aproximación, próximo paso y relacionados;
- acciones apuntan a lead, presupuesto, Ficha 360, presupuestar, reprogramar o cerrar perdido según origen;
- markup móvil usa selector de etapa y tarjetas verticales, sin `<table>` ni ancho mínimo horizontal.

- [ ] **Step 2: Run the UI test and verify it fails**

Run: `cd apps/web && node --test scripts/sales-pipeline-ui.test.mjs scripts/crm-vendor-wiring.test.mjs`

Expected: FAIL porque la ruta y navegación no existen.

- [ ] **Step 3: Implement the server page**

`page.tsx` normaliza `searchParams`, exige sesión/permisos, carga `getSalesPipeline` y renderiza `ModulePage` con título “Embudo comercial”. Los filtros deben ser enlaces/formulario GET para URLs reproducibles.

- [ ] **Step 4: Implement `SalesPipelineBoard`**

En escritorio mostrar métricas, barra de filtros, seis etapas y listado de la etapa seleccionada. En móvil mostrar métricas compactas, selector de etapa y tarjetas apiladas. Reutilizar `Card`, `AppIcon`, `ButtonLink`, `formatCurrency` y estilos actuales.

- [ ] **Step 5: Wire actions and empty states**

Agregar diálogo/formulario de motivo para Perdido, estados “Al día” explicables y mensajes de error sin sacar al usuario de la pantalla.

- [ ] **Step 6: Add UI tests to `test:sales-pipeline` and run it**

Run: `cd apps/web && npm run test:sales-pipeline`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/app/sales-engine/pipeline apps/web/src/lib/navigation.ts apps/web/scripts/sales-pipeline-ui.test.mjs apps/web/scripts/crm-vendor-wiring.test.mjs apps/web/package.json
git commit -m "feat: add sales pipeline workspace"
```

### Task 5: Integración, regresión y publicación preparada

**Files:**
- Modify: `apps/web/package.json`
- Modify only if failures reveal a real integration issue: files owned by Tasks 1–4.

**Interfaces:**
- Consumes: todos los entregables anteriores.
- Produces: paquete verificable y listo para revisión/publicación.

- [ ] **Step 1: Add the pipeline suite to pretest**

Incluir `npm run test:sales-pipeline` en `pretest` para impedir publicaciones futuras que rompan el embudo.

- [ ] **Step 2: Run focused commercial regression tests**

Run:

```bash
cd apps/web
npm run test:sales-pipeline
npm run test:sales-engine
npm run test:principal-seller
npm run test:sales-race
npm run test:commissions
```

Expected: todas las suites pasan.

- [ ] **Step 3: Run lint on changed implementation files**

Run: `cd apps/web && npx eslint src/app/sales-engine/pipeline src/lib/sales-pipeline.ts src/lib/sales-pipeline-domain.ts src/lib/navigation.ts`

Expected: 0 errores.

- [ ] **Step 4: Run the full suite and production build**

Run:

```bash
cd apps/web
npm test
npm run build
```

Expected: suite completa y compilación Next.js exitosas.

- [ ] **Step 5: Verify repository scope**

Run: `git status --short && git diff --stat origin/main...HEAD`

Expected: solo diseño, plan y archivos del paquete de Embudo; ningún PDF, secreto o cambio ajeno.

- [ ] **Step 6: Commit final integration changes**

```bash
git add apps/web/package.json
git commit -m "test: gate unified sales pipeline"
```

