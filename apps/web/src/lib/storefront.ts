import { ApiError } from "@/lib/api-response";
import { presentationPriceForLine } from "@/lib/presentation-pricing";
import { withCompanyContext } from "@/lib/db";
import { dynamicPriceSqlExpression, productMarginCodeExpression } from "@/lib/product-pricing-sql";
import { verifyChallengeToken } from "@/lib/starlim-challenge-token.server";
import {
  STARLIM_CHALLENGE_MINIMUM,
  starlimChallengeDistanceKm,
} from "@/lib/starlim-challenge";

const COMPANY_ID = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StorefrontLine = { productId: string; quantity: number };
export type StorefrontRequest = {
  name: string;
  phone: string;
  email: string;
  brand: string;
  taxId: string;
  businessName: string;
  industry: string;
  businessType: string;
  companyName: string;
  usualPurchases: string[];
  currentSupplier: string;
  supplierCount: string;
  address: string;
  city: string;
  province: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  challengeStartedAt: string;
  challengeToken: string;
  requestKey: string;
  analyticsSessionId: string;
  paymentMethod: "cash" | "qr";
  items: StorefrontLine[];
};

function clean(value: unknown, max = 180) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, max);
}

export function parseStorefrontRequest(value: unknown): StorefrontRequest {
  const body = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const productId = clean(row.productId, 36);
    const quantity = Number(row.quantity);
    return UUID_RE.test(productId) && Number.isInteger(quantity) && quantity > 0 && quantity <= 9999
      ? [{ productId, quantity }]
      : [];
  }).slice(0, 100);
  const parsed = {
    name: clean(body.name), phone: clean(body.phone, 40), email: clean(body.email, 180), brand: clean(body.brand),
    taxId: clean(body.taxId, 20), businessName: clean(body.businessName),
    industry: clean(body.industry), businessType: clean(body.businessType), companyName: clean(body.companyName),
    usualPurchases: (Array.isArray(body.usualPurchases) ? body.usualPurchases : []).map((item) => clean(item, 80)).filter(Boolean).slice(0, 12),
    currentSupplier: clean(body.currentSupplier), supplierCount: clean(body.supplierCount, 40),
    address: clean(body.address, 300), city: clean(body.city),
    province: clean(body.province), notes: clean(body.notes, 1000), items,
    challengeStartedAt: clean(body.challengeStartedAt, 40),
    challengeToken: clean(body.challengeToken, 4096),
    requestKey: clean(body.requestKey, 36),
    analyticsSessionId: clean(body.analyticsSessionId, 36),
    paymentMethod: clean(body.paymentMethod, 10) === "qr" ? "qr" as const : "cash" as const,
    latitude: Number.isFinite(Number(body.latitude)) ? Number(body.latitude) : null,
    longitude: Number.isFinite(Number(body.longitude)) ? Number(body.longitude) : null,
  };
  if (!parsed.name || !parsed.phone) throw new ApiError(400, "Completá nombre y teléfono");
  if (!parsed.address) throw new ApiError(400, "Completá la dirección de entrega");
  if (!items.length) throw new ApiError(400, "Agregá al menos un producto");
  if (!UUID_RE.test(parsed.requestKey)) throw new ApiError(400, "Identificador de solicitud inválido");
  if (parsed.analyticsSessionId && !UUID_RE.test(parsed.analyticsSessionId)) throw new ApiError(400, "Sesión de navegación inválida");
  if (parsed.paymentMethod === "qr" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(parsed.email)) throw new ApiError(400, "Ingresá un email válido para pagar con QR");
  return parsed;
}

export async function createStorefrontRequest(input: StorefrontRequest, portalClientId = "") {
  return withCompanyContext(COMPANY_ID, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`storefront:${input.requestKey}`]);
    const existing = (await client.query<{ id: string; quote_number: string; storefront_challenge_eligible: boolean }>(
      "SELECT id::text, quote_number, storefront_challenge_eligible FROM quotes WHERE empresa_id=$1 AND storefront_request_key=$2 LIMIT 1",
      [COMPANY_ID, input.requestKey],
    )).rows[0];
    if (existing) {
      const stored = (await client.query<{ total_amount: string }>("SELECT total_amount::text FROM quotes WHERE empresa_id=$1 AND id=$2::uuid", [COMPANY_ID, existing.id])).rows[0];
      const request = (await client.query<{id:string}>("SELECT id::text FROM order_requests WHERE empresa_id=$1 AND quote_id=$2::uuid",[COMPANY_ID,existing.id])).rows[0];
      return { requestId: request?.id ?? null, leadId: null, quoteId: existing.id, quoteNumber: existing.quote_number, amount: Number(stored?.total_amount ?? 0), challengeEligible: existing.storefront_challenge_eligible, duplicated: true };
    }
    const productIds = input.items.map((item) => item.productId);
    const products = await client.query<{
      id: string; name: string; code: string; product_unit: string; presentation_units: number;
      price_list_1: string; price_list_2: string; price_list_3: string;
    }>(
      `SELECT p.id::text, p.name, COALESCE(p.sku,'') AS code, p.unit AS product_unit, p.presentation_units,
              ${dynamicPriceSqlExpression("1", "l1_margin").trim()}::text AS price_list_1,
              ${dynamicPriceSqlExpression("1", "l2_margin").trim()}::text AS price_list_2,
              ${dynamicPriceSqlExpression("1", "l3_margin").trim()}::text AS price_list_3
         FROM products p
         LEFT JOIN listas_precio l1 ON l1.empresa_id=p.empresa_id AND l1.nombre ILIKE 'L1%' AND l1.activa=1
         LEFT JOIN listas_precio l2 ON l2.empresa_id=p.empresa_id AND l2.nombre ILIKE 'L2%' AND l2.activa=1
         LEFT JOIN listas_precio l3 ON l3.empresa_id=p.empresa_id AND l3.nombre ILIKE 'L3%' AND l3.activa=1
         LEFT JOIN margenes_listas l1_margin ON l1_margin.empresa_id=p.empresa_id AND l1_margin.lista_id=l1.id AND l1_margin.codigo=${productMarginCodeExpression("p")}
         LEFT JOIN margenes_listas l2_margin ON l2_margin.empresa_id=p.empresa_id AND l2_margin.lista_id=l2.id AND l2_margin.codigo=${productMarginCodeExpression("p")}
         LEFT JOIN margenes_listas l3_margin ON l3_margin.empresa_id=p.empresa_id AND l3_margin.lista_id=l3.id AND l3_margin.codigo=${productMarginCodeExpression("p")}
        WHERE p.empresa_id = $1 AND p.active = true AND p.id = ANY($2::uuid[])`,
      [COMPANY_ID, productIds],
    );
    const byId = new Map(products.rows.map((product) => [product.id, product]));
    if (byId.size !== new Set(productIds).size) throw new ApiError(400, "Uno de los productos ya no está disponible");
    const list3Amount = input.items.reduce((sum, item) => sum + Number(byId.get(item.productId)!.price_list_3) * item.quantity, 0);
    const qualifiesForList2 = list3Amount >= 50_000;
    const pricedItems = input.items.map((item) => {
      const product = byId.get(item.productId)!;
      if (/^OFI-/i.test(product.code)) {
        const pricing = presentationPriceForLine({ productCode: product.code, productUnit: product.product_unit, prices: { OFI: Number(product.price_list_1) }, priceListName: 'OFI', presentationUnits: product.presentation_units, quantity: item.quantity });
        return { ...item, name: product.name, unitPrice: pricing.effectiveUnitPrice, total: pricing.subtotal };
      }
      const presentation = Math.max(1, Number(product.presentation_units ?? 1));
      const volumeQuantity = presentation > 1 ? Math.floor(item.quantity / presentation) * presentation : 0;
      const regularQuantity = item.quantity - volumeQuantity;
      const regularPrice = Number(qualifiesForList2 ? product.price_list_2 : product.price_list_3);
      const total = input.paymentMethod === "qr"
        ? Number(product.price_list_1) * item.quantity
        : Number(product.price_list_1) * volumeQuantity + regularPrice * regularQuantity;
      const unitPrice = total / item.quantity;
      return { ...item, name: product.name, unitPrice, total };
    });
    const estimatedAmount = pricedItems.reduce((sum, item) => sum + item.total, 0);
    const challengeClaims = input.challengeToken ? verifyChallengeToken(input.challengeToken) : null;
    const challengeRequested = Boolean(input.challengeToken || input.challengeStartedAt);
    if (challengeRequested && !challengeClaims) throw new ApiError(400, "El Desafío Starlim venció o su validación no es válida. Activá uno nuevo.");
    const challengeStart = challengeClaims ? new Date(challengeClaims.startedAt) : null;
    const challengeExpiresAt = challengeClaims ? new Date(challengeClaims.expiresAt) : null;
    const challengeDistance = challengeClaims ? starlimChallengeDistanceKm(challengeClaims.latitude, challengeClaims.longitude) : null;
    const challengeEligible = Boolean(challengeClaims && estimatedAmount >= STARLIM_CHALLENGE_MINIMUM);
    if (challengeClaims && !challengeEligible) throw new ApiError(400, "El Desafío Starlim no alcanza la compra mínima");

    const seller = (await client.query<{ id: string; identity: string }>(
      `SELECT p.id::text, COALESCE(NULLIF(p.full_name, ''), NULLIF(p.username, ''), '') AS identity
         FROM usuario_empresa ue JOIN profiles p ON p.id = ue.id_usuario
        WHERE ue.empresa_id = $1 AND ue.activo = true AND ue.role::text IN ('vendedor','jefe','administrador')
        ORDER BY CASE ue.role::text WHEN 'vendedor' THEN 0 WHEN 'jefe' THEN 1 ELSE 2 END, p.username LIMIT 1`,
      [COMPANY_ID],
    )).rows[0];
    if (!seller) throw new ApiError(503, "No hay un comercial disponible para recibir el pedido");

    await client.query("SELECT pg_advisory_xact_lock(83011, $1::int)", [COMPANY_ID]);
    const sequence = await client.query<{ value: string }>(
      `SELECT (COALESCE(MAX(substring(quote_number FROM '^P-([0-9]+)$')::bigint), 0) + 1)::text AS value
         FROM quotes WHERE empresa_id = $1 AND quote_number ~ '^P-[0-9]+$'`, [COMPANY_ID],
    );
    const quoteNumber = `P-${String(Number(sequence.rows[0]?.value ?? 1)).padStart(4, "0")}`;
    const fullAddress = [input.address, input.city, input.province].filter(Boolean).join(", ");
    const location = input.latitude !== null && input.longitude !== null
      ? `Ubicación: ${input.latitude.toFixed(6)}, ${input.longitude.toFixed(6)}` : "Ubicación: carga manual";
    const cartText = pricedItems.map((item) => `${item.quantity} x ${item.name} · ${item.unitPrice.toFixed(2)} c/u`).join("\n");
    const leadNotes = [`Solicitud web ${quoteNumber}`, `Forma de pago: ${input.paymentMethod === "qr" ? "QR Mercado Pago" : "Efectivo contra entrega"}`, challengeEligible && `DESAFÍO STARLIM validado · estimado $${estimatedAmount.toFixed(2)} · distancia ${challengeDistance!.toFixed(2)} km`, `Marca: ${input.brand || "-"}`, input.companyName && `Negocio informado: ${input.companyName}`, `Razón social: ${input.businessName || "-"}`, `CUIT: ${input.taxId || "-"}`, `Rubro: ${input.industry || input.businessType || "-"}`, input.usualPurchases.length && `Compra habitualmente: ${input.usualPurchases.join(", ")}`, input.currentSupplier && `Proveedor actual: ${input.currentSupplier}`, input.supplierCount && `Cantidad de proveedores: ${input.supplierCount}`, `Dirección: ${fullAddress}`, location, input.notes && `Comentarios: ${input.notes}`, "Productos:", cartText].filter(Boolean).join("\n");

    const portalClient = portalClientId ? (await client.query<{ id: string; name: string; legal_name: string; tax_id: string; phone: string; address: string; fiscal_condition: string }>(`SELECT id::text, display_name AS name, COALESCE(legal_name,'') AS legal_name, COALESCE(tax_id,'') AS tax_id, COALESCE(phone,'') AS phone, COALESCE(address,'') AS address, COALESCE(fiscal_condition,'') AS fiscal_condition FROM clients WHERE empresa_id=$1 AND id=$2::uuid`, [COMPANY_ID, portalClientId])).rows[0] : null;
    const requestSource = challengeEligible ? "Desafío Starlim" : portalClient ? "Portal de clientes" : "Tienda web";
    const quote = await client.query<{ id: string }>(
      `INSERT INTO quotes (quote_number, client_id, seller_id, status, total_amount, validity_days, include_vat, vat_rate,
        desired_document, active_price_list, price_list_name, discount_percent, net_amount, discount_amount, subtotal_amount,
        vat_amount, client_name, client_legal_name, client_document, client_fiscal_condition, client_phone, client_address, notes, source_sheet,
        empresa_id, visible_to_all, storefront_challenge_started_at, storefront_challenge_expires_at,
        storefront_challenge_eligible, storefront_estimated_amount, storefront_distance_km, storefront_request_key)
       VALUES ($1,$9::uuid,$2::uuid,'pendiente',ROUND($14*1.21,2),15,true,21,'factura_b',1,'Tienda web · escalas L3/L2/L1',0,$14,0,$14,ROUND($14*0.21,2),$3,$4,$5,$10,$6,$7,$16,$17,$8,true,$11,$12,$13,$14,$15,$18)
       RETURNING id::text`,
      [quoteNumber, seller.id, portalClient?.name || input.brand || input.name, portalClient?.legal_name || input.businessName, portalClient?.tax_id || input.taxId, portalClient?.phone || input.phone, portalClient?.address || fullAddress, COMPANY_ID, portalClient?.id || null, portalClient?.fiscal_condition || "", challengeStart, challengeExpiresAt, challengeEligible, estimatedAmount, challengeDistance, leadNotes, requestSource, input.requestKey],
    );
    for (const [sortOrder, item] of pricedItems.entries()) {
      await client.query(
        `INSERT INTO quote_items (quote_id, product_id, description, quantity, unit_price, discount, total_amount, empresa_id, sort_order)
         VALUES ($1::uuid,$2::uuid,$3,$4,$5,0,$6,$7,$8)`,
        [quote.rows[0]!.id, item.productId, item.name, item.quantity, item.unitPrice, item.total, COMPANY_ID, sortOrder],
      );
    }
    const requestId = (await client.query<{id:string}>(
      `INSERT INTO order_requests (empresa_id,quote_id,channel,payment_method)
       VALUES ($1,$2::uuid,$3,$4) RETURNING id::text`,
      [COMPANY_ID,quote.rows[0]!.id,challengeEligible ? "desafio" : portalClient ? "portal" : "tienda",input.paymentMethod],
    )).rows[0]!.id;
    const analyticsSessionId = input.analyticsSessionId || input.requestKey;
    await client.query(
      `INSERT INTO storefront_events (empresa_id,session_id,event_type,channel,request_id)
       VALUES ($1,$2::uuid,'request_submitted',$3,$4::uuid)`,
      [COMPANY_ID,analyticsSessionId,challengeEligible ? "desafio" : portalClient ? "portal" : "tienda",requestId],
    );
    await client.query(
      `UPDATE storefront_checkout_sessions SET status='enviada',request_id=$1::uuid,submitted_at=now(),last_activity_at=now()
        WHERE empresa_id=$2 AND session_id=$3::uuid`,
      [requestId,COMPANY_ID,analyticsSessionId],
    );
    return { requestId, leadId: null, quoteId: quote.rows[0]!.id, quoteNumber, amount: Math.round(estimatedAmount * 1.21 * 100) / 100, challengeEligible, duplicated: false };
  });
}
