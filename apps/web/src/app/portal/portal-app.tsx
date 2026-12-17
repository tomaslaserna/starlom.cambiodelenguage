"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CustomerWhatsAppButton } from "@/components/customer-whatsapp-button";
import { PortalQuotes } from "./portal-quotes";
import { PortalAccountStatement } from "./portal-account-statement";
import { useVisibilityAwarePolling } from "@/components/use-visibility-aware-polling";
import { formatCurrency } from "@/lib/format";
import { portalCurrentOrders, portalCurrentPayments, type PortalHistoryScope } from "@/lib/portal-history";
import { PortalHistorySection } from "./portal-history-section";

type Summary = {
  profile: { email: string; displayName: string };
  preferences: { notify_orders: boolean; notify_invoices: boolean; notify_offers: boolean };
  clients: { id: string; name: string; address: string; locality: string }[];
  sales: { id: string; client_id: string; number: string; date: string; status: string; total: string; outstanding: string; invoice_number: string; item_count: number; collection_status: string }[];
  payments: { id: string; payment_id?: string; client_id: string; sale_id: string; date: string; description: string; amount: string }[];
  invoices: { id: string; client_id: string; date: string; number: string; total: string; kind: "invoice" | "credit_note" | "debit_note" }[];
  quotes: { id: string; client_id: string; number: string; issue_date: string; expiration_date: string; total: string; status: string }[];
  balances: Record<string, number>;
  balance: number;
  groupSummary: {
    balance: number;
    deliveredTotal: number;
    deliveredLast90Days: number;
    activeBranches: number;
    inactiveBranches: number;
    branches: {
      clientId: string;
      name: string;
      locality: string;
      balance: number;
      deliveredTotal: number;
      deliveredLast90Days: number;
      deliveredOrders: number;
      lastPurchaseDate: string | null;
      status: "active" | "inactive" | "never";
    }[];
  };
  updatedAt: string;
};

type CheckoutState = { intentId: string; amount: number; checkoutUrl: string; qrDataUrl: string; status: "created" | "checking" | "pending" | "approved" | "rejected" | "cancelled" };

function supabaseBrowser() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key, { auth: { detectSessionInUrl: true, persistSession: true } }) : null;
}

const PAYMENT_FAST_POLL_MS = 3_000;
const PAYMENT_FAST_WINDOW_MS = 60_000;
const PAYMENT_SLOW_POLL_MS = 10_000;
const PORTAL_REFRESH_MS = 60_000;

export function PortalApp() {
  const client = useMemo(() => supabaseBrowser(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [accessMode, setAccessMode] = useState<"login" | "link">("login");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [branch, setBranch] = useState("");
  const [selectedSales, setSelectedSales] = useState<string[]>([]);
  const [checkout, setCheckout] = useState<CheckoutState | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [historyResult, setHistoryResult] = useState<{ key: string; scope: PortalHistoryScope } | null>(null);
  const historyKey = `${session?.user.id}:${branch}:${summary?.updatedAt}`;
  const historyScope = historyResult?.key === historyKey ? historyResult.scope : null;
  const receiveHistoryScope = useCallback((scope: PortalHistoryScope) => setHistoryResult({ key: historyKey, scope }), [historyKey]);

  useEffect(() => {
    if (!client) return;
    client.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data } = client.auth.onAuthStateChange((_event, next) => { setSession(next); });
    return () => data.subscription.unsubscribe();
  }, [client]);

  const refreshSummary = useCallback(async (showError = false) => {
    if (!session) return;
    try {
      const response = await fetch("/api/portal/summary", { headers: { authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      const data = payload.data as Summary;
      setSummary(data);
      setBranch((current) => current === "all" || data.clients.some((item) => item.id === current) ? current : data.clients.length > 1 ? "all" : data.clients[0]?.id || "");
      setError("");
    } catch (cause) {
      if (showError) setError(cause instanceof Error ? cause.message : "No pudimos cargar tu cuenta");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const headers = { authorization: `Bearer ${session.access_token}` };
    fetch("/api/portal/checkout/reconcile", { method: "POST", headers, cache: "no-store" })
      .catch(() => null)
      .finally(() => void refreshSummary(true));
  }, [session, refreshSummary]);

  useVisibilityAwarePolling(refreshSummary, {
    enabled: Boolean(session), intervalMs: PORTAL_REFRESH_MS, runImmediately: false,
    refreshOnFocus: true, refreshOnVisible: true,
  });

  useEffect(() => {
    if (!checkout) return;
    window.requestAnimationFrame(() => document.getElementById("resultado-pago")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }, [checkout]);

  const paymentIntentId = checkout?.intentId;
  const paymentPollingEnabled = Boolean(
    paymentIntentId &&
    session &&
    checkout &&
    !["approved", "rejected", "cancelled"].includes(checkout.status),
  );
  const checkPayment = useCallback(async () => {
    if (!paymentIntentId || !session) return;
      setCheckout((current) => current ? { ...current, status: "checking" } : current);
      try {
        const response = await fetch(`/api/portal/checkout/${encodeURIComponent(paymentIntentId)}/status`, { headers: { authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "No pudimos verificar el pago");
        const status = payload.data.status as CheckoutState["status"];
        setCheckout((current) => current ? { ...current, status } : current); setError("");
        if (status === "approved") {
          const summaryResponse = await fetch("/api/portal/summary", { headers: { authorization: `Bearer ${session.access_token}` }, cache: "no-store" });
          const summaryPayload = await summaryResponse.json();
          if (summaryResponse.ok) { setSummary(summaryPayload.data as Summary); setSelectedSales([]); }
        }
      } catch { setCheckout((current) => current ? { ...current, status: "pending" } : current); setError("No pudimos verificar el pago en este momento. El QR sigue vigente y volveremos a intentarlo automáticamente."); }
  }, [paymentIntentId, session]);
  useVisibilityAwarePolling(checkPayment, {
    enabled: paymentPollingEnabled,
    intervalMs: PAYMENT_FAST_POLL_MS,
    slowAfterMs: PAYMENT_FAST_WINDOW_MS,
    slowIntervalMs: PAYMENT_SLOW_POLL_MS,
  });

  async function requestAccess(event: FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    if (!client) return;
    const redirectTo = `${window.location.origin}/portal`;
    const { error: authError } = await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo } });
    if (authError) setError("Ese correo todavía no fue habilitado por Starlim.");
    else setMessage("Te enviamos un enlace seguro. Revisá tu correo para ingresar.");
  }

  async function signIn(event: FormEvent) {
    event.preventDefault(); setError(""); setMessage(""); setLoading(true);
    if (!client) return;
    const { error: authError } = await client.auth.signInWithPassword({ email, password });
    if (authError) setError("Correo o contraseña incorrectos. Si es tu primera vez, pedí un enlace seguro.");
    setLoading(false);
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    if (!client || newPassword.length < 8) { setError("La contraseña debe tener al menos 8 caracteres."); return; }
    const { error: authError } = await client.auth.updateUser({ password: newPassword });
    if (authError) setError("No pudimos guardar la contraseña. Volvé a intentarlo.");
    else { setNewPassword(""); setMessage("Contraseña guardada. La próxima vez podrás ingresar directamente."); }
  }

  const isGroupView = branch === "all";
  const sales = summary?.sales.filter((sale) => isGroupView || !branch || sale.client_id === branch) ?? [];
  const payments = summary?.payments.filter((payment) => isGroupView || !branch || payment.client_id === branch) ?? [];
  const currentOrders = historyScope ? portalCurrentOrders(sales, historyScope) : [];
  const currentPayments = historyScope ? portalCurrentPayments(payments, historyScope) : [];
  const invoices = summary?.invoices.filter((invoice) => isGroupView || !branch || invoice.client_id === branch) ?? [];
  const quotes = summary?.quotes.filter((quote) => isGroupView || !branch || quote.client_id === branch) ?? [];
  const branchBalance = isGroupView ? Number(summary?.balance ?? 0) : branch ? Number(summary?.balances?.[branch] ?? 0) : Number(summary?.balance ?? 0);
  const repeatableSale = sales.find((sale) => sale.item_count > 0);
  const payableSales = sales.filter((sale) => Number(sale.outstanding) > 0.005 && sale.status === "entregado" && !["pendiente_aprobacion","en_proceso"].includes(sale.collection_status)).toSorted((a, b) => a.date.localeCompare(b.date));

  async function openDocument(path: string) {
    if (!session) return;
    setError("");
    const response = await fetch(path, { headers: { authorization: `Bearer ${session.access_token}` } });
    if (!response.ok) { const payload = await response.json().catch(() => ({})); setError(payload.error || "No pudimos abrir el comprobante"); return; }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a"); anchor.href = url; anchor.target = "_blank"; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function createCheckout() {
    if (!session || !branch || !selectedSales.length) return;
    setCheckoutLoading(true); setError(""); setMessage(""); setCheckout(null);
    try {
      const response = await fetch("/api/portal/checkout", { method: "POST", headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" }, body: JSON.stringify({ clientId: branch, saleIds: selectedSales }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "No pudimos iniciar el pago");
      setCheckout({ ...payload.data, status: "created" });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No pudimos iniciar el pago"); }
    finally { setCheckoutLoading(false); }
  }

  async function savePreferences(key: keyof Summary["preferences"], checked: boolean) {
    if (!summary || !session) return;
    setError("");
    setMessage("");
    const previous = summary.preferences;
    const next = { ...previous, [key]: checked };
    setSummary({ ...summary, preferences: next });
    try {
      const response = await fetch("/api/portal/preferences", { method: "PATCH", headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" }, body: JSON.stringify({ notifyOrders: next.notify_orders, notifyInvoices: next.notify_invoices, notifyOffers: next.notify_offers }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "No pudimos guardar tus preferencias");
      setMessage("Preferencias guardadas.");
    } catch (cause) {
      setSummary((current) => current ? { ...current, preferences: previous } : current);
      setError(cause instanceof Error ? cause.message : "No pudimos guardar tus preferencias");
    }
  }

  return <main className="min-h-screen bg-[#f3f7fc] text-[#172033]">
    <CustomerWhatsAppButton />
    <header className="border-b border-[#dbe5f1] bg-[#075ac7] px-5 py-4 text-white"><div className="mx-auto flex max-w-6xl items-center justify-between"><Image alt="Starlim" className="h-auto w-32" height={58} src="/starlim-logo-white.png" width={150} /><Link className="rounded-xl border border-white/30 px-4 py-2 text-sm font-bold" href="/tienda">Ir a la tienda</Link></div></header>
    {!session ? <section className="mx-auto grid min-h-[70vh] max-w-md place-items-center px-5 py-12"><form className="w-full rounded-3xl border border-[#dbe5f1] bg-white p-7 shadow-xl" onSubmit={accessMode === "login" ? signIn : requestAccess}><span className="text-xs font-extrabold uppercase tracking-[.12em] text-[#075ac7]">Portal de clientes</span><h1 className="mt-2 text-3xl font-black">{accessMode === "login" ? "Ingresar a mi cuenta" : "Recuperar acceso"}</h1><p className="mt-3 text-[#64748b]">{accessMode === "login" ? "Usá el correo habilitado y tu contraseña." : "Te enviaremos un enlace seguro para entrar y crear una contraseña."}</p><label className="mt-6 grid gap-2 text-sm font-bold">Correo electrónico<input autoComplete="email" className="min-h-12 rounded-xl border border-[#cbd8e8] px-4 outline-none focus:border-[#075ac7]" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} /></label>{accessMode === "login" ? <label className="mt-4 grid gap-2 text-sm font-bold">Contraseña<input autoComplete="current-password" className="min-h-12 rounded-xl border border-[#cbd8e8] px-4 outline-none focus:border-[#075ac7]" minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} /></label> : null}{message ? <p className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{message}</p> : null}{error ? <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}<button className="mt-5 min-h-12 w-full rounded-xl bg-[#075ac7] font-extrabold text-white disabled:opacity-50" disabled={loading} type="submit">{accessMode === "login" ? "Ingresar" : "Enviar enlace seguro"}</button><button className="mt-4 w-full text-sm font-bold text-[#075ac7]" onClick={() => { setAccessMode(accessMode === "login" ? "link" : "login"); setError(""); setMessage(""); }} type="button">{accessMode === "login" ? "Primera vez u olvidé mi contraseña" : "Ya tengo contraseña"}</button></form></section>
    : <section className="mx-auto max-w-6xl px-5 py-8">{loading ? <p className="rounded-2xl bg-white p-6 font-bold">Cargando tu cuenta…</p> : !summary && error ? <div className="rounded-2xl border border-red-200 bg-white p-6"><p className="font-bold text-red-700">{error}</p><button className="mt-4 text-sm font-bold text-[#075ac7]" onClick={() => client?.auth.signOut()} type="button">Salir</button></div> : summary ? <div className="grid gap-6">
      <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-[#075ac7] via-[#096bd7] to-[#0b86df] p-6 text-white shadow-lg sm:p-8"><div className="flex flex-wrap items-end justify-between gap-4"><div><span className="text-xs font-extrabold uppercase tracking-[.14em] text-white/75">Mi cuenta Starlim</span><h1 className="mt-2 text-3xl font-black sm:text-4xl">Hola, {summary.profile.displayName || summary.profile.email}</h1><p className="mt-2 max-w-2xl text-sm text-white/80 sm:text-base">Pedidos, comprobantes y pagos en un solo lugar. Elegí qué necesitás hacer y resolvelo en pocos pasos.</p></div><button className="rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/20" onClick={() => client?.auth.signOut()} type="button">Cerrar sesión</button></div></div>
      {summary.clients.length > 1 ? <label className="grid max-w-md gap-2 text-sm font-bold">Vista<select className="min-h-12 rounded-xl border border-[#cbd8e8] bg-white px-4" onChange={(event) => { setBranch(event.target.value); setSelectedSales([]); setCheckout(null); }} value={branch}><option value="all">Todas las sucursales</option>{summary.clients.map((item) => <option key={item.id} value={item.id}>{item.name}{item.locality ? ` · ${item.locality}` : ""}</option>)}</select></label> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><PortalMetric label={isGroupView ? "Saldo total del grupo" : "Saldo de la sucursal"} value={formatCurrency(branchBalance)} /><PortalMetric label={isGroupView ? "Compras últimos 90 días" : "Pedidos visibles"} value={isGroupView ? formatCurrency(summary.groupSummary.deliveredLast90Days) : String(sales.length)} /><PortalMetric label={isGroupView ? "Sucursales activas" : "Último pedido"} value={isGroupView ? `${summary.groupSummary.activeBranches} de ${summary.clients.length}` : sales[0]?.date || "Sin pedidos"} /><PortalMetric label={isGroupView ? "Sin compras en 90 días" : "Sucursal"} value={isGroupView ? String(summary.groupSummary.inactiveBranches) : summary.clients.find((item) => item.id === branch)?.name || "-"} /></div>
      <p className="-mt-3 text-right text-xs font-semibold text-[#64748b]">Información actualizada {new Date(summary.updatedAt).toLocaleString("es-AR")}</p>
      {message ? <p className="rounded-2xl bg-emerald-50 p-4 font-bold text-emerald-700">{message}</p> : null}{error ? <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 font-bold text-amber-800">{error}</p> : null}
      {isGroupView ? <PortalGroupOverview onSelect={setBranch} summary={summary.groupSummary} /> : <>
      <nav aria-label="Navegación del portal" className="sticky top-2 z-20 flex gap-2 overflow-x-auto rounded-2xl border border-[#dbe5f1] bg-white/95 p-2 shadow-md backdrop-blur">
        <PortalNavLink href="#cuenta-corriente" label="Cuenta corriente" /><PortalNavLink href="#presupuestos" label="Presupuestos" /><PortalNavLink href="#pedidos" label="Pedidos" /><PortalNavLink href="#facturas" label="Facturas" /><PortalNavLink href="#pagos" label="Pagos" /><PortalNavLink href="#pagar" label="Pagar ahora" /><PortalNavLink href="#preferencias" label="Preferencias" />
      </nav>
      <div><span className="text-xs font-extrabold uppercase tracking-[.12em] text-[#075ac7]">Acciones rápidas</span><h2 className="mt-1 text-2xl font-black">¿Qué querés hacer?</h2></div>
      <nav aria-label="Accesos rápidos del portal" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <PortalShortcut accent description="Tus productos habituales primero, con buscador simple y beneficios personalizados." href={`/portal/pedido?clientId=${encodeURIComponent(branch)}`} title="Armar un pedido" />
        {repeatableSale ? <PortalShortcut description="Cargá el último pedido en un carrito editable para agregar o quitar productos." href={`/portal/pedido?clientId=${encodeURIComponent(branch)}&repeatSaleId=${encodeURIComponent(repeatableSale.id)}`} title="Repetir último pedido" /> : <div className="rounded-2xl border border-[#dbe5f1] bg-white p-5 opacity-60"><strong className="text-lg">Repetir último pedido</strong><span className="mt-2 block text-sm text-[#64748b]">Todavía no hay un pedido con productos para repetir.</span></div>}
        <PortalShortcut description="Consultá pedidos anteriores y abrí sus remitos." href="#pedidos" title="Historial de compras" />
        <PortalShortcut description="Visualizá todas las facturas emitidas." href="#facturas" title="Ver facturas" />
        <PortalShortcut description="Revisá únicamente los pagos ya aprobados." href="#pagos" title="Ver pagos" />
        <PortalShortcut description="Elegí facturas pendientes y pagalas en el acto." href="#pagar" title="Pagar facturas" />
      </nav>
      {branch ? <PortalAccountStatement key={`${session.user.id}:${branch}`} clientId={branch} accessToken={session.access_token} updatedAt={summary.updatedAt} onHistoryScope={receiveHistoryScope} /> : null}
      <PortalQuotes accessToken={session.access_token} onChanged={(value) => setSummary(value as Summary)} quotes={quotes} />
      <PortalHistorySection key={`orders:${historyKey}`} id="pedidos" scope={historyScope}>{(complete) => <PortalDocumentTable key={String(complete)} title="Historial de pedidos" empty={complete ? "Todavía no hay pedidos para esta sucursal." : "No hay pedidos en este período. Podés ver todo el historial."} rows={(complete ? sales : currentOrders).map((sale) => ({ id: sale.id, cells: [sale.date, sale.number || "Pedido", sale.status, formatCurrency(Number(sale.total))] }))} onOpen={(id) => openDocument(`/api/portal/documents/orders/${id}`)} />}</PortalHistorySection>
      <div className="scroll-mt-5" id="facturas"><PortalDocumentTable title="Facturas y notas fiscales" empty="Todavía no hay comprobantes fiscales emitidos para esta sucursal." rows={invoices.map((invoice) => ({ id: `${invoice.kind}:${invoice.id}`, cells: [invoice.date, `${invoice.kind === "credit_note" ? "Nota de crédito" : invoice.kind === "debit_note" ? "Nota de débito" : "Factura"} ${invoice.number}`, formatCurrency(Number(invoice.total))] }))} onOpen={(key) => { const [kind, id] = key.split(":"); openDocument(kind === "invoice" ? `/api/portal/documents/invoices/${id}` : `/api/portal/documents/notes/${id}`); }} /></div>
      <PortalHistorySection key={`payments:${historyKey}`} id="pagos" scope={historyScope}>{(complete) => <PortalTable key={String(complete)} title="Pagos realizados y registrados" empty={complete ? "No hay pagos aprobados registrados." : "No hay pagos posteriores al último cierre. Podés ver todo el historial."} rows={(complete ? payments : currentPayments).map((payment) => [payment.date, payment.description, `Pago ${formatCurrency(Number(payment.amount))}`])} />}</PortalHistorySection>
      <PaymentCheckout checkout={checkout} loading={checkoutLoading} onCreate={createCheckout} onToggle={(id) => { setCheckout(null); setSelectedSales((current) => { const position = payableSales.findIndex((sale) => sale.id === id); return current.includes(id) ? payableSales.slice(0, position).map((sale) => sale.id) : payableSales.slice(0, position + 1).map((sale) => sale.id); }); }} sales={payableSales} selected={selectedSales} />
      <section className="scroll-mt-5 rounded-2xl border border-[#dbe5f1] bg-white p-5" id="preferencias"><h2 className="text-xl font-black">Avisos por correo</h2><p className="mt-1 text-sm text-[#64748b]">Elegí qué novedades querés recibir en {summary.profile.email}.</p><div className="mt-4 grid gap-3 sm:grid-cols-3"><Preference checked={summary.preferences.notify_orders} label="Estado de pedidos" onChange={(v) => savePreferences("notify_orders", v)} /><Preference checked={summary.preferences.notify_invoices} label="Facturas y vencimientos" onChange={(v) => savePreferences("notify_invoices", v)} /><Preference checked={summary.preferences.notify_offers} label="Ofertas y novedades" onChange={(v) => savePreferences("notify_offers", v)} /></div></section>
      <section className="rounded-2xl border border-[#dbe5f1] bg-white p-5"><h2 className="text-xl font-black">Contraseña de acceso</h2><p className="mt-1 text-sm text-[#64748b]">Creala después de ingresar por primera vez o cambiala cuando quieras.</p><form className="mt-4 flex flex-wrap gap-3" onSubmit={savePassword}><input autoComplete="new-password" className="min-h-11 min-w-64 flex-1 rounded-xl border border-[#cbd8e8] px-4" minLength={8} onChange={(event) => setNewPassword(event.target.value)} placeholder="Nueva contraseña (mínimo 8 caracteres)" required type="password" value={newPassword} /><button className="min-h-11 rounded-xl bg-[#075ac7] px-5 font-bold text-white" type="submit">Guardar contraseña</button></form></section>
      </>}
    </div> : null}</section>}
  </main>;
}

function PaymentCheckout({ sales, selected, checkout, loading, onToggle, onCreate }: {
  sales: Summary["sales"];
  selected: string[];
  checkout: CheckoutState | null;
  loading: boolean;
  onToggle: (id: string) => void;
  onCreate: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const total = sales.filter((sale) => selected.includes(sale.id)).reduce((sum, sale) => sum + Number(sale.outstanding), 0);
  return <section className="scroll-mt-5 overflow-hidden rounded-2xl border border-[#bcd5ef] bg-white shadow-sm" id="pagar">
    <div className="border-b border-[#e4ebf3] bg-gradient-to-r from-[#eef6ff] to-white px-5 py-5"><span className="text-xs font-extrabold uppercase tracking-[.12em] text-[#075ac7]">Pago inmediato</span><h2 className="mt-1 text-2xl font-black">Seleccioná qué querés pagar</h2><p className="mt-1 text-sm text-[#64748b]">Los comprobantes se pagan del más antiguo al más reciente. Al elegir uno, también se incluirán los anteriores pendientes.</p></div>
    {sales.length ? <div className="divide-y divide-[#edf1f6]">{sales.slice(0, showAll ? sales.length : 3).map((sale) => {
      const outstanding = Number(sale.outstanding);
      const partiallyPaid = outstanding + 0.005 < Number(sale.total);
      return <label className="grid cursor-pointer items-center gap-3 px-5 py-4 hover:bg-[#f7faff] sm:grid-cols-[auto_1.2fr_1fr_1fr_auto]" key={sale.id}><input checked={selected.includes(sale.id)} className="size-5 accent-[#075ac7]" onChange={() => onToggle(sale.id)} type="checkbox" /><strong>{sale.invoice_number ? `Factura ${sale.invoice_number}` : sale.number || "Pedido"}</strong><span className="text-sm text-[#64748b]">{sale.date}</span><span><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-extrabold ${partiallyPaid ? "bg-amber-100 text-amber-800" : "bg-red-50 text-red-700"}`}>{partiallyPaid ? "Pago parcial" : "Impago"}</span>{partiallyPaid ? <small className="mt-1 block font-semibold text-[#64748b]">Original {formatCurrency(Number(sale.total))}</small> : null}</span><strong className="text-red-600">{formatCurrency(outstanding)}</strong></label>;
    })}{sales.length > 3 ? <ShowMoreButton expanded={showAll} hiddenCount={sales.length - 3} onClick={() => setShowAll((value) => !value)} /> : null}</div> : <p className="p-5 font-bold text-emerald-700">No tenés comprobantes pendientes para esta sucursal.</p>}
    {sales.length ? <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#e4ebf3] bg-[#f8fbff] p-5"><div><span className="text-sm font-bold text-[#64748b]">Total seleccionado</span><strong className="block text-2xl font-black text-[#172033]">{formatCurrency(total)}</strong></div><button className="min-h-12 rounded-xl bg-[#075ac7] px-6 font-extrabold text-white disabled:opacity-50" disabled={!selected.length || loading} onClick={onCreate} type="button">{loading ? "Preparando pago…" : "Generar QR de Mercado Pago"}</button></div> : null}
    {checkout ? <div aria-live="polite" className="scroll-mt-6 border-t border-[#bcd5ef] p-5" id="resultado-pago" role="status">{checkout.status === "approved" ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center"><span className="mx-auto grid size-12 place-items-center rounded-full bg-emerald-600 text-2xl font-black text-white">✓</span><h3 className="mt-3 text-2xl font-black text-emerald-800">Pago confirmado</h3><p className="mt-2 font-semibold text-emerald-700">Recibimos {formatCurrency(checkout.amount)} y ya actualizamos tu cuenta.</p></div> : <div className="grid items-center gap-5 md:grid-cols-[auto_1fr]"><Image alt="QR para pagar con Mercado Pago" className="mx-auto size-56 rounded-2xl border border-[#dbe5f1]" height={224} src={checkout.qrDataUrl} unoptimized width={224} /><div><h3 className="text-xl font-black">Escaneá y pagá {formatCurrency(checkout.amount)}</h3><div className="mt-4 grid gap-2 text-sm font-bold"><PaymentStep active label="QR generado" /><PaymentStep active={checkout.status !== "created"} label="Verificando acreditación" /><PaymentStep active={false} label="Aplicando a tu cuenta" /></div><p className="mt-4 text-sm text-[#64748b]">{checkout.status === "rejected" ? "Mercado Pago rechazó el pago. Podés generar un nuevo QR." : checkout.status === "cancelled" ? "Este QR venció por seguridad. Generá uno nuevo para continuar." : "Esta pantalla se actualiza automáticamente. No hace falta recargarla."}</p>{!["rejected", "cancelled"].includes(checkout.status) ? <a className="mt-4 inline-flex min-h-12 items-center rounded-xl bg-[#009ee3] px-5 font-extrabold text-white" href={checkout.checkoutUrl} rel="noreferrer" target="_blank">Abrir Mercado Pago</a> : null}</div></div>}</div> : null}
  </section>;
}

function PaymentStep({ label, active }: { label: string; active: boolean }) { return <span className={`flex items-center gap-2 ${active ? "text-[#075ac7]" : "text-[#94a3b8]"}`}><span className={`size-2.5 rounded-full ${active ? "animate-pulse bg-[#075ac7]" : "bg-[#cbd5e1]"}`} />{label}</span>; }

function PortalMetric({ label, value }: { label: string; value: string }) { const pending = label.startsWith("Saldo") && value !== formatCurrency(0); return <div className="rounded-2xl border border-[#dbe5f1] bg-white p-5 shadow-sm"><span className="text-xs font-extrabold uppercase tracking-[.08em] text-[#64748b]">{label}</span><strong className={`mt-2 block text-2xl font-black ${pending ? "text-red-600" : ""}`}>{value}</strong>{pending ? <span className="mt-1 block text-xs font-bold text-red-600">Pendiente de pago</span> : null}</div>; }

function PortalGroupOverview({ summary, onSelect }: { summary: Summary["groupSummary"]; onSelect: (clientId: string) => void }) {
  const leader = summary.branches[0];
  return <section className="overflow-hidden rounded-3xl border border-[#bcd5ef] bg-white shadow-sm">
    <div className="border-b border-[#dbe5f1] bg-gradient-to-r from-[#eaf4ff] to-white p-6"><span className="text-xs font-extrabold uppercase tracking-[.12em] text-[#075ac7]">Vista consolidada</span><h2 className="mt-1 text-2xl font-black">Resumen de todas las sucursales</h2><p className="mt-2 text-sm text-[#64748b]">Compará consumos y saldos sin mezclar la documentación. Para ver facturas, pagos o hacer un pedido, abrí una sucursal.</p></div>
    {leader ? <div className="grid gap-4 border-b border-[#edf1f6] bg-[#f8fbff] p-5 sm:grid-cols-2"><div><span className="text-xs font-extrabold uppercase text-[#64748b]">Sucursal con mayor consumo</span><strong className="mt-1 block text-lg">{leader.name}</strong><span className="text-sm text-[#075ac7]">{formatCurrency(leader.deliveredLast90Days)} en 90 días</span></div><div><span className="text-xs font-extrabold uppercase text-[#64748b]">Compra histórica entregada</span><strong className="mt-1 block text-lg">{formatCurrency(summary.deliveredTotal)}</strong><span className="text-sm text-[#64748b]">Total de las sucursales habilitadas</span></div></div> : null}
    <div className="border-b border-[#edf1f6] p-5"><h3 className="font-black">Beneficios al comprar desde el portal</h3><div className="mt-3 grid gap-3 sm:grid-cols-3"><PortalBenefit title="Presentaciones completas" description="El carrito detecta cuánto falta para acceder al precio por presentación." /><PortalBenefit title="Pago rápido" description="Muestra el ahorro adicional disponible al pagar en efectivo o QR." /><PortalBenefit title="Volumen por sucursal" description="Cada sucursal ve sus productos habituales y la condición que alcanza con su pedido." /></div></div>
    <div className="divide-y divide-[#edf1f6]">{summary.branches.map((branch, index) => <button className="grid w-full items-center gap-3 p-5 text-left transition hover:bg-[#f7faff] sm:grid-cols-[auto_minmax(210px,1.4fr)_1fr_1fr_1fr_auto]" key={branch.clientId} onClick={() => onSelect(branch.clientId)} type="button"><span className="grid size-9 place-items-center rounded-full bg-[#eef6ff] text-sm font-black text-[#075ac7]">{index + 1}</span><span><strong className="block">{branch.name}</strong><small className="text-[#64748b]">{branch.locality || "Sucursal"}</small></span><span><small className="block text-[#64748b]">Compras 90 días</small><b>{formatCurrency(branch.deliveredLast90Days)}</b></span><span><small className="block text-[#64748b]">Saldo</small><b className={branch.balance > 0.005 ? "text-red-600" : "text-emerald-700"}>{formatCurrency(branch.balance)}</b></span><span><small className="block text-[#64748b]">Última compra</small><b>{branch.lastPurchaseDate || "Sin compras"}</b></span><span className={`rounded-full px-3 py-1 text-xs font-extrabold ${branch.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{branch.status === "active" ? "Activa" : branch.status === "never" ? "Sin compras" : "Sin compras en 90 días"}</span></button>)}</div>
  </section>;
}
function PortalBenefit({ title, description }: { title: string; description: string }) { return <div className="rounded-2xl border border-[#dbe5f1] bg-[#f8fbff] p-4"><strong className="block text-sm">{title}</strong><span className="mt-1 block text-xs leading-5 text-[#64748b]">{description}</span></div>; }
function Preference({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) { return <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#dbe5f1] p-4 font-bold"><input checked={checked} className="size-5 accent-[#075ac7]" onChange={(event) => onChange(event.target.checked)} type="checkbox" />{label}</label>; }
function PortalTable({ title, rows, empty }: { title: string; rows: string[][]; empty: string }) {
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const filtered = rows.filter((row) => row.some((cell) => cell.toLocaleLowerCase("es").includes(query.trim().toLocaleLowerCase("es"))));
  const visible = filtered.slice(0, showAll ? filtered.length : 3);
  return <section className="overflow-hidden rounded-2xl border border-[#dbe5f1] bg-white shadow-sm">
    <RecordHeader count={filtered.length} title={title} />
    {rows.length > 3 ? <div className="border-b border-[#edf1f6] p-4"><input aria-label={`Buscar en ${title}`} className="min-h-11 w-full rounded-xl border border-[#cbd8e8] px-4 text-sm outline-none focus:border-[#075ac7]" onChange={(event) => { setQuery(event.target.value); setShowAll(false); }} placeholder="Buscar por fecha, número o estado" value={query} /></div> : null}
    {visible.length ? <div className="divide-y divide-[#edf1f6]">{visible.map((row, index) => <div className="grid gap-1 px-5 py-4 transition hover:bg-[#f8fbff] sm:grid-cols-4" key={`${row[0]}-${index}`}>{row.map((cell, cellIndex) => { const normalized = cell.toLocaleLowerCase("es"); const tone = normalized.includes("entregado") ? "font-bold text-emerald-600" : normalized.startsWith("cargo ") ? "font-bold text-red-600" : cellIndex === 1 ? "font-bold" : "text-sm text-[#53657a]"; return <span className={tone} key={cellIndex}>{cell}</span>; })}</div>)}{filtered.length > 3 ? <ShowMoreButton expanded={showAll} hiddenCount={filtered.length - 3} onClick={() => setShowAll((value) => !value)} /> : null}</div> : <p className="p-5 text-[#64748b]">{query ? "No encontramos registros con esa búsqueda." : empty}</p>}
  </section>;
}

function PortalDocumentTable({ title, rows, empty, onOpen }: { title: string; rows: { id: string; cells: string[] }[]; empty: string; onOpen: (id: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const filtered = rows.filter((row) => row.cells.some((cell) => cell.toLocaleLowerCase("es").includes(query.trim().toLocaleLowerCase("es"))));
  const visible = filtered.slice(0, showAll ? filtered.length : 3);
  return <section className="overflow-hidden rounded-2xl border border-[#dbe5f1] bg-white shadow-sm">
    <RecordHeader count={filtered.length} title={title} />
    {rows.length > 3 ? <div className="border-b border-[#edf1f6] p-4"><input aria-label={`Buscar en ${title}`} className="min-h-11 w-full rounded-xl border border-[#cbd8e8] px-4 text-sm outline-none focus:border-[#075ac7]" onChange={(event) => { setQuery(event.target.value); setShowAll(false); }} placeholder="Buscar por fecha, número o estado" value={query} /></div> : null}
    {visible.length ? <div className="divide-y divide-[#edf1f6]">{visible.map((row) => <div className="grid items-center gap-x-5 gap-y-3 px-5 py-4 transition hover:bg-[#f8fbff] sm:grid-cols-[minmax(110px,.8fr)_minmax(220px,1.5fr)_minmax(100px,.7fr)_minmax(120px,.8fr)_auto]" key={row.id}>{row.cells.map((cell, index) => <span className={`${index === 1 ? "font-bold" : cell.toLowerCase().includes("entregado") ? "font-bold text-emerald-600" : "text-sm text-[#53657a]"} ${index === row.cells.length - 1 ? "sm:text-right" : ""}`} key={index}>{cell}</span>)}<button className="min-h-10 rounded-lg border border-[#bcd5ef] px-4 text-sm font-bold text-[#075ac7] transition hover:border-[#075ac7] hover:bg-[#eef6ff]" onClick={() => onOpen(row.id)} type="button">Ver PDF</button></div>)}{filtered.length > 3 ? <ShowMoreButton expanded={showAll} hiddenCount={filtered.length - 3} onClick={() => setShowAll((value) => !value)} /> : null}</div> : <p className="p-5 text-[#64748b]">{query ? "No encontramos registros con esa búsqueda." : empty}</p>}
  </section>;
}
function PortalShortcut({ title, description, href, accent = false }: { title: string; description: string; href: string; accent?: boolean }) { return <Link className={`rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 ${accent ? "border-[#075ac7] bg-[#075ac7] text-white" : "border-[#bcd5ef] bg-white hover:border-[#075ac7]"}`} href={href}><strong className="text-lg">{title}</strong><span className={`mt-2 block text-sm ${accent ? "text-white/75" : "text-[#64748b]"}`}>{description}</span></Link>; }
function PortalNavLink({ href, label }: { href: string; label: string }) { return <a className="shrink-0 rounded-xl px-4 py-2.5 text-sm font-extrabold text-[#53657a] transition hover:bg-[#eef6ff] hover:text-[#075ac7]" href={href}>{label}</a>; }
function RecordHeader({ title, count }: { title: string; count: number }) { return <div className="flex items-center justify-between gap-3 border-b border-[#e4ebf3] px-5 py-4"><h2 className="text-xl font-black">{title}</h2><span className="rounded-full bg-[#eef6ff] px-3 py-1 text-xs font-extrabold text-[#075ac7]">{count} {count === 1 ? "registro" : "registros"}</span></div>; }
function ShowMoreButton({ expanded, hiddenCount, onClick }: { expanded: boolean; hiddenCount: number; onClick: () => void }) { return <button className="flex min-h-12 w-full items-center justify-center bg-[#f8fbff] px-5 text-sm font-extrabold text-[#075ac7] transition hover:bg-[#eef6ff]" onClick={onClick} type="button">{expanded ? "Ver menos" : `Ver ${hiddenCount} más`}</button>; }
