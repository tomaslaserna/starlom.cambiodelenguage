# Starlim Mobile PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convertir el ERP actual en una PWA instalable y segura, con navegación móvil para clientes, presupuestos, pedidos, listas de precios, pagos, cuentas corrientes y calendario.

**Architecture:** La PWA vive dentro de `apps/web` y reutiliza las rutas, sesiones y permisos existentes. Un manifiesto y un service worker mínimo habilitan instalación y shell offline, pero excluyen autenticación, APIs y datos comerciales del caché; la navegación móvil se deriva de permisos efectivos del usuario.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, CSS, Web App Manifest, Service Worker nativo, Node test runner.

**Spec:** `docs/plans/2026-12-02-mobile-pwa-design.md`

## Global Constraints

- La primera versión requiere conexión para leer o registrar datos comerciales y financieros.
- No almacenar en caché clientes, precios, pedidos, presupuestos, pagos, cuentas corrientes, autenticación ni respuestas de `/api/**`.
- Conservar la sesión actual `HttpOnly`, `Secure` en producción y `SameSite=Lax`, con sus vencimientos existentes.
- Todas las rutas y acciones siguen sujetas a permisos del servidor.
- No crear una API, base de datos ni aplicación móvil paralela.
- No publicar en Play Store o App Store en esta etapa.

## Review Focus

- Usuario sin permiso de cobranzas: no debe ver ni poder abrir la acción rápida de pago.
- Dispositivo sin conexión: debe recibir el fallback offline y nunca una página comercial cacheada.
- Nueva versión del service worker durante un formulario incompleto: no debe recargar automáticamente ni perder cambios.
- Sesión vencida desde la app instalada: debe volver al login sin quedar atrapada en el shell.
- iPhone sin evento `beforeinstallprompt`: debe mostrar instrucciones manuales y no un botón de instalación inoperante.

---

## File Structure

- `apps/web/src/app/manifest.ts`: manifiesto PWA tipado y valores de instalación.
- `apps/web/public/sw.js`: política de caché explícita y fallback de navegación offline.
- `apps/web/public/offline.html`: pantalla estática sin datos privados.
- `apps/web/public/icons/*`: íconos de aplicación estándar, maskable y Apple Touch Icon.
- `apps/web/src/components/pwa-lifecycle.tsx`: registro, actualización segura e instalación.
- `apps/web/src/components/pwa-install-card.tsx`: UI de instalación e instrucciones de iPhone.
- `apps/web/src/lib/mobile-navigation.ts`: modelo puro de destinos y acciones filtrados por permisos.
- `apps/web/src/components/seller-mobile-navigation.tsx`: render táctil del modelo móvil.
- `apps/web/src/components/module-page.tsx`: integra navegación, permisos y ciclo PWA.
- `apps/web/src/app/globals.css`: estilos standalone, safe areas, instalación y navegación.
- `apps/web/scripts/pwa-contract.test.mjs`: contrato de manifiesto, worker, assets y registro.
- `apps/web/scripts/mobile-navigation.test.mjs`: permisos y estructura de navegación.

### Task 1: Contrato PWA, manifiesto e íconos

**Files:**
- Create: `apps/web/scripts/pwa-contract.test.mjs`
- Create: `apps/web/src/app/manifest.ts`
- Create: `apps/web/public/icons/icon-192.png`
- Create: `apps/web/public/icons/icon-512.png`
- Create: `apps/web/public/icons/icon-maskable-512.png`
- Create: `apps/web/src/app/apple-icon.png`
- Modify: `apps/web/src/app/layout.tsx`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `manifest(): MetadataRoute.Manifest` with `start_url: "/"`, `display: "standalone"`, theme `#075ac7`, and the three PWA icon entries.
- Produces: root metadata that advertises Apple web-app capability and the manifest.

- [ ] **Step 1: Write the failing contract test**

Add tests named `manifest exposes standalone branded install metadata`, `layout advertises iOS web app metadata`, and `required install icons exist with the declared dimensions`. Assert the exact values and inspect PNG dimensions from their IHDR headers.

- [ ] **Step 2: Run the contract test and verify it fails**

Run: `npm --prefix apps/web exec -- node --test scripts/pwa-contract.test.mjs`  
Expected: FAIL because `manifest.ts` and icons do not exist.

- [ ] **Step 3: Implement the manifest, metadata and branded icons**

Create `manifest(): MetadataRoute.Manifest`; use `name: "Starlim"`, `short_name: "Starlim"`, `description: "Gestión comercial y operativa de Starlim"`, `background_color: "#f5f7fb"`, `theme_color: "#075ac7"`, `orientation: "portrait-primary"`, and `categories: ["business", "productivity"]`. Generate square branded PNGs at 192, 512, maskable 512, and Apple 180 pixels.

- [ ] **Step 4: Run the PWA contract test**

Run: `npm --prefix apps/web exec -- node --test scripts/pwa-contract.test.mjs`  
Expected: PASS for manifest, metadata and icons; worker assertions remain pending only if kept in later tests.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/app/manifest.ts apps/web/src/app/layout.tsx apps/web/src/app/apple-icon.png apps/web/public/icons apps/web/scripts/pwa-contract.test.mjs apps/web/package.json
git commit -m "feat: add installable Starlim PWA manifest"
```

### Task 2: Service worker seguro y ciclo de instalación

**Files:**
- Create: `apps/web/public/sw.js`
- Create: `apps/web/public/offline.html`
- Create: `apps/web/src/components/pwa-lifecycle.tsx`
- Create: `apps/web/src/components/pwa-install-card.tsx`
- Modify: `apps/web/src/app/layout.tsx`
- Modify: `apps/web/src/app/globals.css`
- Test: `apps/web/scripts/pwa-contract.test.mjs`

**Interfaces:**
- Produces: `PwaLifecycle(): JSX.Element`, mounted once in the root layout.
- Produces: `PwaInstallCard({ className?: string }): JSX.Element | null` using a shared client-side install state.
- Service worker contract: cache only `/offline.html` and versioned same-origin static assets; bypass `/api/`, `/login`, `/logout`, authenticated HTML and non-GET requests.

- [ ] **Step 1: Extend the failing contract tests**

Add `service worker never caches private business routes`, `offline navigation returns only the static fallback`, `lifecycle registers /sw.js in production`, `updates never force reload`, and `iOS receives manual install instructions`. Assert deny-list coverage for `/api/`, auth routes, document requests, and all non-GET requests.

- [ ] **Step 2: Run tests and verify failure**

Run: `npm --prefix apps/web exec -- node --test scripts/pwa-contract.test.mjs`  
Expected: FAIL because the worker and lifecycle components do not exist.

- [ ] **Step 3: Implement the minimal service worker**

Use a versioned cache constant. Precache only `/offline.html`. For navigation failures return the fallback without writing the requested page to cache. For same-origin immutable Next static assets use cache-first. Return immediately for `/api/`, auth paths, non-GET and cross-origin requests.

- [ ] **Step 4: Implement lifecycle and installation UI**

Register `/sw.js` only in production on `load`. Capture `beforeinstallprompt`, expose an explicit install action, detect standalone mode, show iOS instructions when appropriate, and notify about a waiting worker without automatic reload.

- [ ] **Step 5: Mount lifecycle and style safe areas**

Mount `PwaLifecycle` in `layout.tsx`. Add standalone/safe-area rules and compact installation card styles without changing desktop layout.

- [ ] **Step 6: Run the PWA tests**

Run: `npm --prefix apps/web exec -- node --test scripts/pwa-contract.test.mjs`  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/public/sw.js apps/web/public/offline.html apps/web/src/components/pwa-lifecycle.tsx apps/web/src/components/pwa-install-card.tsx apps/web/src/app/layout.tsx apps/web/src/app/globals.css apps/web/scripts/pwa-contract.test.mjs
git commit -m "feat: add safe PWA lifecycle and offline fallback"
```

### Task 3: Navegación móvil basada en permisos

**Files:**
- Create: `apps/web/src/lib/mobile-navigation.ts`
- Create: `apps/web/scripts/mobile-navigation.test.mjs`
- Modify: `apps/web/src/components/seller-mobile-navigation.tsx`
- Modify: `apps/web/src/components/module-page.tsx`
- Modify: `apps/web/src/app/globals.css`
- Modify: `apps/web/package.json`

**Interfaces:**
- Produces: `buildMobileNavigation(input: { allowedPermissionKeys: ReadonlySet<string>; role: string }): { primary: MobileDestination[]; quickActions: MobileAction[]; more: MobileDestination[] }`.
- `MobileDestination`: `{ href: string; label: string; icon: AppIconName; activePrefixes: string[] }`.
- `MobileAction`: `{ href: string; label: string; description: string; icon: AppIconName; permissionKey?: string }`.
- Consumes: `NavigationAuthorization.allowedPermissionKeys` from `module-page.tsx`.

- [ ] **Step 1: Write failing permission tests**

Test that all-authorized users receive Clientes, Presupuestos, Pedidos, Precios, Cuentas corrientes and Calendario; a user without cobranzas cannot see `/payments/accounts` or the payment action; and a seller keeps the central client/quote/order actions. Assert selected destinations stay first and overflow routes live under `more`.

- [ ] **Step 2: Run tests and verify failure**

Run: `npm --prefix apps/web exec -- node --test scripts/mobile-navigation.test.mjs`  
Expected: FAIL because `mobile-navigation.ts` does not exist.

- [ ] **Step 3: Implement the pure navigation model**

Map existing navigation permission keys to the requested mobile destinations. Treat administrator and jefe according to existing authorization output rather than hard-coding access. Filter every destination and quick action before rendering.

- [ ] **Step 4: Refactor mobile navigation to consume the model**

Change `SellerMobileNavigation` to accept the result of `buildMobileNavigation`; render Inicio, Clientes, `+`, Presupuestos and Más. The Más sheet contains Pedidos, Precios, Cuentas corrientes, Calendario and logout-compatible access through the existing drawer.

- [ ] **Step 5: Enable the mobile shell for any authorized role**

In `ModulePage`, derive the model from `authorization` and render the mobile navigation whenever it contains destinations. Preserve the full desktop sidebar and server-side permission checks.

- [ ] **Step 6: Run navigation and existing authorization tests**

Run: `npm --prefix apps/web exec -- node --test scripts/mobile-navigation.test.mjs scripts/principal-seller-access.test.mjs scripts/customer-access.test.mjs`  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/mobile-navigation.ts apps/web/scripts/mobile-navigation.test.mjs apps/web/src/components/seller-mobile-navigation.tsx apps/web/src/components/module-page.tsx apps/web/src/app/globals.css apps/web/package.json
git commit -m "feat: add permission-aware mobile ERP navigation"
```

### Task 4: Entrada móvil, instalación y operaciones críticas

**Files:**
- Modify: `apps/web/src/app/page.tsx`
- Modify: `apps/web/src/components/pwa-install-card.tsx`
- Modify: `apps/web/src/app/globals.css`
- Create: `apps/web/scripts/mobile-pwa-ui.test.mjs`
- Modify: `apps/web/package.json`

**Interfaces:**
- Consumes: `PwaInstallCard` from Task 2.
- Produces: a permission-neutral install prompt on the authenticated home page and mobile shortcuts that route to existing modules only.

- [ ] **Step 1: Write failing UI wiring tests**

Assert the authenticated home imports and renders `PwaInstallCard`, quick links use existing routes, buttons retain mobile touch sizes, and no UI copy promises offline transaction support.

- [ ] **Step 2: Run tests and verify failure**

Run: `npm --prefix apps/web exec -- node --test scripts/mobile-pwa-ui.test.mjs`  
Expected: FAIL because the home page has no install card.

- [ ] **Step 3: Add the installation entry and mobile summary**

Render the install card near the home shortcuts. Keep current statistics and notifications; use existing permission-filtered navigation rather than duplicating authorization logic.

- [ ] **Step 4: Harden critical mobile submissions**

Inspect customer, quote, order and payment submit components; ensure each existing pending state disables its primary submit button and preserves the current confirmation behavior. Add only missing guards, with a source contract assertion per changed component.

- [ ] **Step 5: Run UI and transaction regression tests**

Run: `npm --prefix apps/web exec -- node --test scripts/mobile-pwa-ui.test.mjs scripts/customer-payment-action-result.test.mjs scripts/payment-allocation.test.mjs scripts/quote-update.test.mjs scripts/order-confirmation.test.mjs`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/app/page.tsx apps/web/src/components/pwa-install-card.tsx apps/web/src/app/globals.css apps/web/scripts/mobile-pwa-ui.test.mjs apps/web/package.json
git commit -m "feat: add mobile install entry and submission guards"
```

### Task 5: Verificación integral y preview

**Files:**
- Modify only if verification exposes defects.
- Test: all PWA/mobile tests plus existing project suite.

**Interfaces:**
- Consumes all outputs from Tasks 1–4.
- Produces a Vercel preview URL suitable for real Android and iPhone installation tests.

- [ ] **Step 1: Run focused tests**

Run: `npm --prefix apps/web exec -- node --test scripts/pwa-contract.test.mjs scripts/mobile-navigation.test.mjs scripts/mobile-pwa-ui.test.mjs`  
Expected: PASS.

- [ ] **Step 2: Run lint and full web test suite**

Run: `npm --prefix apps/web run lint`  
Expected: exit 0.  
Run: `npm --prefix apps/web test`  
Expected: all tests pass.

- [ ] **Step 3: Run production build**

Run: `npm --prefix apps/web run build`  
Expected: exit 0 and manifest route generated.

- [ ] **Step 4: Verify the built worker policy**

Serve the production build locally and confirm: manifest loads, service worker activates, installability criteria pass, offline navigation shows `offline.html`, `/api/**` is absent from Cache Storage, and login redirects remain live-network responses.

- [ ] **Step 5: Deploy a preview and test real devices**

Create a Vercel preview without promoting it. On Android verify automatic install prompt and standalone launch. On iPhone verify Share → Add to Home Screen, standalone launch, safe areas and manual install copy.

- [ ] **Step 6: Exercise the complete authorized flow**

With a test account, verify client create/view, quote create/view/PDF, order create/view, price-list download, partial payment/current account, calendar, session expiry and recovery from loss of connectivity. Confirm denied modules remain absent for a restricted user.

- [ ] **Step 7: Commit final verification fixes**

```bash
git add apps/web
git commit -m "fix: complete mobile PWA verification"
```

## Self-Review Result

- Spec coverage: installation, requested modules, security, connectivity, permissions, error handling, verification and gradual preview are each assigned to a task.
- Step scan: every implementation step names an exact file, interface or assertion; no production code is prescribed beyond fixed contract values.
- Type consistency: `buildMobileNavigation` is the single navigation interface shared by Tasks 3–4.
- Review focus: all five high-risk conditions are pinned to Tasks 2–4 and rechecked in Task 5.
- Proportion: the plan splits the work into five independently reviewable deliverables without creating a second application.
