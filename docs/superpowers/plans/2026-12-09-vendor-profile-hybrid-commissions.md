# Perfil de vendedor y comisiones híbridas — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crear el Perfil de vendedor dentro de Motor de ventas y calcular comisiones trazables como cobrable acumulada / total generado, liberadas proporcionalmente por cobros reales.

**Architecture:** Una migración aditiva introduce identidad UUID de vendedor, política versionada y libro único por venta. El dominio congela clasificación y porcentaje al entregar; una reconciliación idempotente recalcula bases vigentes y disponibilidad desde pagos, E-cheques acreditados y ajustes, sin depender de nombres libres. Una página protegida presenta el perfil propio y permite a administración/jefatura consultar otros vendedores.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, PostgreSQL/Supabase, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-09-vendor-profile-hybrid-commissions-design.md`

## Global Constraints

- Vigencia inicial: `2026-12-01`; ventas anteriores clasifican el ciclo pero no generan comisión.
- Base de comisión: neto sin IVA después de descuentos y ajustes operativos no duplicados por su espejo fiscal.
- Nuevo: `10% / 50% / 10%`; recuperado tras más de 90 días: `10% / 30% / 10%`.
- La proporción cobrada se calcula con bruto final aplicado y se aplica sobre la comisión neta.
- E-cheq libera únicamente con `admin_echeqs.status = 'cleared'`; anulación revierte disponibilidad.
- Identidad por UUID; textos de vendedor son instantáneas canónicas, no claves de cálculo.
- `comisiones.ver_propia` habilita el perfil propio; `comisiones.ver_todas` es sensible y habilita perfiles ajenos.
- Todas las lecturas y escrituras quedan aisladas por `empresa_id` y son idempotentes.
- No ejecutar pagos automáticos de comisión desde Tesorería.

## Review Focus

- Dos ventas entregadas el mismo día deben conservar un orden estable y aplicar una sola vez 10/50/10 o 10/30/10.
- Una NC total debe quitar la venta de la secuencia y reclasificar las posteriores sin duplicar el espejo fiscal.
- Un pago parcial anulado debe liberar y luego revertir exactamente la misma proporción.
- Un saldo a favor reaplicado debe conservar `payment_id` y no liberar dos veces la misma cobranza.
- Un E-cheq recibido no libera; acreditado libera; cancelado vuelve a cero.

---

### Task 1: Esquema, permisos e identidad canónica

**Files:**
- Create: `supabase/migrations/20261209193000_vendor_hybrid_commissions.sql`
- Create: `apps/web/scripts/vendor-commission-schema.test.mjs`
- Modify: `apps/web/package.json`
- Modify: `apps/web/src/lib/route-auth.ts`

**Interfaces:**
- Produces: `vendor_commission_policies`, `vendor_commission_entries`, `clients.origin_seller_id`, `clients.assigned_seller_id`, permisos `comisiones.ver_propia` y `comisiones.ver_todas`.
- Produces: `COMMISSIONS_OWN_READ_PERMISSION` y `COMMISSIONS_ALL_READ_PERMISSION` de tipo `Permission`.

- [ ] **Step 1: Escribir la prueba fallida de migración**

Verificar en `vendor-commission-schema.test.mjs`: tablas y restricciones tenant-safe, `UNIQUE (empresa_id, sale_id)`, política inicial 2026-12-01 con 90/10/50/10/10/30/10, columnas UUID de cliente, permisos propios/todos y RLS/grants para `starlim_app`.

- [ ] **Step 2: Ejecutar la prueba y comprobar que falla**

Run: `node --test scripts/vendor-commission-schema.test.mjs`
Expected: FAIL porque la migración y los permisos todavía no existen.

- [ ] **Step 3: Implementar la migración aditiva**

Crear las tablas versionadas, índices, RLS, grants y política inicial. Backfillear los UUID solo cuando el alias normalizado coincide inequívocamente con un perfil activo de la empresa. Canonizar `LUCAS`, `AUGUSTO`, `MATIAS`, `FRAN`/`FRANCISCO` en ventas, clientes, metas y configuración; registrar colisiones o ambiguos en `audit_log` sin asignarlos.

- [ ] **Step 4: Exponer permisos y agregar la prueba al comando general**

Agregar en `route-auth.ts` las dos constantes y otorgar `comisiones.ver_propia` al rol vendedor en la migración. `comisiones.ver_todas` queda sensible y disponible por `*` a administración/jefatura.

- [ ] **Step 5: Ejecutar prueba y verificar que pasa**

Run: `node --test scripts/vendor-commission-schema.test.mjs`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261209193000_vendor_hybrid_commissions.sql apps/web/scripts/vendor-commission-schema.test.mjs apps/web/package.json apps/web/src/lib/route-auth.ts
git commit -m "feat: add hybrid commission ledger schema"
```

### Task 2: Motor determinista de clasificación y cálculo

**Files:**
- Create: `apps/web/src/lib/vendor-commission-domain.ts`
- Create: `apps/web/scripts/vendor-commission-domain.test.mjs`

**Interfaces:**
- Produces: `classifyCommissionSales(sales: CommissionSale[], policy: CommissionPolicy): ClassifiedCommissionSale[]`.
- Produces: `calculateCommissionAmounts(input: CommissionAmountInput): CommissionAmounts`.
- `CommissionSale` incluye `saleId`, `clientId`, `sellerId`, `deliveredAt`, `saleNumber`, `netCurrent`, `grossCurrent`.

- [ ] **Step 1: Escribir pruebas fallidas del dominio**

Cubrir: cliente nuevo 10/50/10; recuperado después de más de 90 días 10/30/10; exactamente 90 días no recupera; neto cero no consume posición; orden idéntico usa saleNumber/UUID; bruto parcial libera proporción sobre comisión neta; importes limitados a total y redondeados a centavos.

- [ ] **Step 2: Ejecutar las pruebas y comprobar que fallan**

Run: `node --test scripts/vendor-commission-domain.test.mjs`
Expected: FAIL por módulo inexistente.

- [ ] **Step 3: Implementar funciones puras**

Implementar las interfaces sin acceso a base ni reloj global. El llamador entrega historial ya ordenable y política explícita.

- [ ] **Step 4: Ejecutar pruebas y verificar que pasan**

Run: `node --test scripts/vendor-commission-domain.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/vendor-commission-domain.ts apps/web/scripts/vendor-commission-domain.test.mjs
git commit -m "feat: classify vendor commission cycles"
```

### Task 3: Libro idempotente, cobros y ajustes

**Files:**
- Create: `apps/web/src/lib/vendor-commissions.ts`
- Create: `apps/web/scripts/vendor-commission-ledger.test.mjs`
- Modify: `apps/web/src/lib/orders.ts`
- Modify: `apps/web/src/lib/customer-accounts.ts`
- Modify: `apps/web/src/lib/finance.ts`
- Modify: `apps/web/src/lib/sales-documents.ts`

**Interfaces:**
- Consumes: `classifyCommissionSales`, `calculateCommissionAmounts` de Task 2.
- Produces: `reconcileVendorCommissions(companyId: number, options?: { saleId?: string }): Promise<CommissionReconciliation>`.
- Produces: `reconcileVendorCommissionsTx(client: PoolClient, companyId: number, options?: { saleId?: string }): Promise<CommissionReconciliation>` para hooks transaccionales.

- [ ] **Step 1: Escribir pruebas fallidas del libro**

Fijar SQL y comportamiento para: alta única por venta entregada desde 2026-12-01; uso del evento `pedido.entregado`; base neta desde items/IVA con NC/ND operativa y exclusión de espejo fiscal; cálculo de pagos como créditos menos débitos de reversión; E-cheq solo `cleared`; venta sin seller UUID a pendientes administrativos.

- [ ] **Step 2: Escribir pruebas fallidas de procedencia de saldo a favor**

En `customer-accounts.ts`, exigir que `applyCustomerCredit` divida la imputación por origen y conserve el `payment_id` real; nunca debe crear más crédito elegible que el efectivo originalmente registrado.

- [ ] **Step 3: Ejecutar pruebas y comprobar que fallan**

Run: `node --test scripts/vendor-commission-ledger.test.mjs scripts/customer-accounts-wiring.test.mjs`
Expected: FAIL en reconciliación y procedencia nuevas.

- [ ] **Step 4: Implementar reconciliación idempotente**

Bloquear por empresa/cliente, cargar política vigente, clasificar por `client_id`, hacer UPSERT por `(empresa_id, sale_id)` y recalcular valores vigentes. Registrar cambios materiales en `audit_log`; no borrar filas históricas.

- [ ] **Step 5: Integrar los eventos de negocio**

Invocar reconciliación después de entrega, registro/aprobación/anulación de cobro, aplicación de crédito, acreditación/cancelación de E-cheq y creación de NC/ND. Cada hook usa la misma transacción cuando ya existe una.

- [ ] **Step 6: Ejecutar pruebas y verificar que pasan**

Run: `node --test scripts/vendor-commission-ledger.test.mjs scripts/customer-accounts-wiring.test.mjs scripts/administration-v2.test.mjs scripts/sales-adjustments.test.mjs`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/vendor-commissions.ts apps/web/scripts/vendor-commission-ledger.test.mjs apps/web/src/lib/orders.ts apps/web/src/lib/customer-accounts.ts apps/web/src/lib/finance.ts apps/web/src/lib/sales-documents.ts
git commit -m "feat: reconcile commissions with collections"
```

### Task 4: Lectura del Perfil de vendedor

**Files:**
- Create: `apps/web/src/lib/vendor-profile.ts`
- Create: `apps/web/scripts/vendor-profile.test.mjs`
- Modify: `apps/web/src/lib/crm.ts`

**Interfaces:**
- Consumes: `reconcileVendorCommissions` de Task 3.
- Produces: `listCommissionSellers(session: AuthSession): Promise<CommissionSellerOption[]>`.
- Produces: `getVendorProfileDashboard(session: AuthSession, sellerId?: string): Promise<VendorProfileDashboard>`.
- `VendorProfileDashboard` contiene KPIs, `commission.available/total/generatedThisMonth/releasedThisMonth`, detalle por venta y pendientes sin identidad.

- [ ] **Step 1: Escribir pruebas fallidas del read model**

Cubrir perfil propio, rechazo de sellerId ajeno sin `comisiones.ver_todas`, selección administrativa autorizada, métricas por UUID, clientes propios/asignados sin doble conteo, presupuestos vigentes, recompra y totales de comisión reconciliados con filas.

- [ ] **Step 2: Ejecutar y comprobar que falla**

Run: `node --test scripts/vendor-profile.test.mjs`
Expected: FAIL por read model inexistente.

- [ ] **Step 3: Implementar el read model**

Reusar seguimiento y misiones existentes; no duplicar su lógica. Reemplazar en `crm.ts` el cálculo textual de comisión por delegación al nuevo módulo, manteniendo compatibilidad para consumidores actuales.

- [ ] **Step 4: Ejecutar y verificar que pasa**

Run: `node --test scripts/vendor-profile.test.mjs scripts/crm-vendor.test.mjs scripts/crm-vendor-wiring.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/vendor-profile.ts apps/web/scripts/vendor-profile.test.mjs apps/web/src/lib/crm.ts
git commit -m "feat: build vendor profile read model"
```

### Task 5: Pantalla y navegación de Motor de ventas

**Files:**
- Create: `apps/web/src/app/sales-engine/profile/page.tsx`
- Create: `apps/web/src/app/sales-engine/profile/vendor-commission-table.tsx`
- Create: `apps/web/scripts/vendor-profile-ui.test.mjs`
- Modify: `apps/web/src/lib/navigation.ts`
- Modify: `apps/web/src/app/sales-engine/page.tsx`

**Interfaces:**
- Consumes: `getVendorProfileDashboard` y `listCommissionSellers` de Task 4.

- [ ] **Step 1: Escribir prueba fallida de UI y navegación**

Exigir submenús **Misiones** y **Perfil de vendedor**, indicador principal `$cobrable / $total`, indicadores mensuales, selector solo con permiso sensible, siete KPIs solicitados, filtros de detalle y accesos a cliente/cuenta/venta/WhatsApp.

- [ ] **Step 2: Ejecutar y comprobar que falla**

Run: `node --test scripts/vendor-profile-ui.test.mjs`
Expected: FAIL por ruta y submenú inexistentes.

- [ ] **Step 3: Implementar página responsive**

Usar `ModulePage`, `PageHeader`, `StatCard`, `DataTable` y componentes compartidos. Los estados vacíos deben mostrar cero y acciones útiles; no esconder errores de carga.

- [ ] **Step 4: Ejecutar y verificar que pasa**

Run: `node --test scripts/vendor-profile-ui.test.mjs scripts/static.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/sales-engine/profile apps/web/scripts/vendor-profile-ui.test.mjs apps/web/src/lib/navigation.ts apps/web/src/app/sales-engine/page.tsx
git commit -m "feat: add seller profile to sales engine"
```

### Task 6: Retirar la comisión nula heredada y verificar el circuito completo

**Files:**
- Modify: `apps/web/src/lib/vendors-management.ts`
- Modify: `apps/web/src/app/employees/vendors/page.tsx`
- Modify: `apps/web/src/app/employees/vendors/actions.ts`
- Modify: `apps/web/src/lib/supervisor-lab/dot-data.ts`
- Create: `apps/web/scripts/vendor-commission-migration.test.mjs`

**Interfaces:**
- Consumes: read model y libro de Tasks 3–4.

- [ ] **Step 1: Escribir prueba fallida de retiro seguro**

Exigir que RR.HH. deje de calcular `ventas × vendor_commissions`, enlace al Perfil de vendedor y mantenga `vendor_commissions` solo como legado reversible. Actualizar el catálogo de LA TIRRA con las tablas nuevas sin exponer remuneraciones a usuarios no autorizados.

- [ ] **Step 2: Ejecutar y comprobar que falla**

Run: `node --test scripts/vendor-commission-migration.test.mjs`
Expected: FAIL mientras la pantalla heredada siga siendo la fuente.

- [ ] **Step 3: Implementar retiro y conciliación inicial**

Hacer que la primera lectura administrativa ejecute la reconciliación idempotente de ventas desde 2026-12-01. Mostrar cantidad de ventas sin vendedor identificable y no atribuirlas automáticamente.

- [ ] **Step 4: Ejecutar verificaciones focalizadas**

Run: `node --test scripts/vendor-commission-*.test.mjs scripts/crm-vendor*.test.mjs scripts/customer-accounts-wiring.test.mjs scripts/administration-v2.test.mjs scripts/sales-adjustments.test.mjs`
Expected: PASS, 0 fallas.

- [ ] **Step 5: Ejecutar verificación completa**

Run: `npm test`
Expected: PASS, 0 fallas.

Run: `npm run build`
Expected: exit 0 y compilación TypeScript correcta.

- [ ] **Step 6: Inspeccionar conciliación antes de publicar**

Comparar por vendedor suma de filas contra encabezado; auditar ventas desde 2026-12-01 sin `seller_id`; confirmar que ninguna venta anterior generó entrada.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/vendors-management.ts apps/web/src/app/employees/vendors/page.tsx apps/web/src/app/employees/vendors/actions.ts apps/web/src/lib/supervisor-lab/dot-data.ts apps/web/scripts/vendor-commission-migration.test.mjs
git commit -m "refactor: replace legacy vendor commissions"
```
