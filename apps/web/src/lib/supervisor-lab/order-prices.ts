import "server-only";
import type { AuthSession } from "@/lib/auth";
import { queryWithCompanyContext, withCompanyReadSnapshot } from "@/lib/db";
import { money, samePriceListName, type ProductPriceMap } from "@/lib/order-pricing";
import { ivaAmount } from "@/lib/order-confirmation";
import { presentationPriceForLine } from "@/lib/presentation-pricing";
import { orderPriceMapJoin } from "@/lib/product-pricing-sql";
import { saleOrderDocument, saleVatRateForDocument } from "@/lib/receipt-types";
import { selectUnambiguousCustomerMatch } from "@/lib/supervisor-lab/product-pattern";
import { searchSupervisorCustomers } from "@/lib/supervisor-lab/read-model";

type RequestedItem = { product: string; quantity: number; unit: "unidad" | "pack" };
type Candidate = {
  position: number; exact: boolean; sku: string; name: string; unit: string | null;
  presentation_units: number; prices: ProductPriceMap;
};

// Keep decimals and dimensions in one token: 5 L must not match 0,5 L.
function catalogKey(expression: string) {
  const folded = `translate(lower(${expression}), 'áéíóúü×', 'aeiouux')`;
  const decimals = `regexp_replace(${folded}, '(?<=[0-9])[.,](?=[0-9])', '·', 'g')`;
  const dimensions = `regexp_replace(${decimals}, '(?<=[0-9]) *x *(?=[0-9])', 'x', 'g')`;
  return `trim(regexp_replace(${dimensions}, '[^a-zñ0-9·]+', ' ', 'g'))`;
}

async function findProducts(companyId: number, items: RequestedItem[]) {
  const result = await queryWithCompanyContext<Candidate>(companyId, `
    WITH catalog AS MATERIALIZED (
      SELECT p.id, p.empresa_id, p.sku, p.name, p.unit, p.presentation_units,
             p.category_code, p.category, p.cost, ${catalogKey("p.name")} AS name_key
      FROM products p WHERE p.empresa_id = $1 AND p.active
    ), requests AS (
      SELECT term, ordinality::int AS position, ${catalogKey("term")} AS search
      FROM unnest($2::text[]) WITH ORDINALITY AS input(term, ordinality)
    )
    SELECT r.position, p.exact, p.sku, p.name, p.unit, p.presentation_units,
           COALESCE(price_map.list_prices, '{}'::jsonb) AS prices
    FROM requests r
    CROSS JOIN LATERAL (
      SELECT c.*, COALESCE(lower(c.sku) = lower(r.term), false) OR c.name_key = r.search AS exact
      FROM catalog c
      WHERE r.search <> '' AND (lower(c.sku) = lower(r.term)
        OR string_to_array(c.name_key, ' ') @> string_to_array(r.search, ' '))
      ORDER BY exact DESC, c.name, c.id LIMIT 6
    ) p
    ${orderPriceMapJoin()}
    ORDER BY r.position, p.exact DESC, p.name, p.id
  `, [companyId, items.map(item => item.product)], { cache: false });
  return result.rows;
}

function priceLine(item: RequestedItem, candidates: Candidate[], priceList: string) {
  const exact = candidates.filter(row => row.exact);
  const matches = exact.length ? exact : candidates;
  if (matches.length !== 1) {
    return {
      requested: item,
      issue: matches.length ? "Elegir presentación" : "Sin coincidencia activa",
      options: matches.map(({ name, sku }) => ({ name, sku })),
    };
  }
  const product = matches[0];
  const base = { requested: item, name: product.name, sku: product.sku };
  if (!(product.prices[priceList] > 0)) return { ...base, issue: "Sin precio vigente en la lista" };

  const packaged = /^(pack|paquete|caja|bulto|rollo)$/i.test(product.unit ?? "")
    || /\bpack\b|\bx\s*\d+\s*(?:un|u|unidades)\b/i.test(product.name);
  const pack = item.unit === "pack" && !packaged;
  if (pack && !(product.presentation_units > 1)) {
    return { ...base, issue: "Confirmar unidades por pack", pricePerErpUnit: product.prices[priceList] };
  }
  const quantity = item.quantity * (pack ? product.presentation_units : 1);
  const price = presentationPriceForLine({
    productCode: product.sku, productUnit: product.unit ?? undefined,
    prices: product.prices, priceListName: priceList, presentationUnits: product.presentation_units, quantity,
  });
  return { ...base, quantity, unitPrice: price.effectiveUnitPrice, subtotal: price.subtotal };
}

export function getCustomerOrderPrices(session: AuthSession, search: string, items: RequestedItem[]) {
  return withCompanyReadSnapshot(session.companyId, async () => {
    const matches = await searchSupervisorCustomers(session, search);
    const selected = selectUnambiguousCustomerMatch(matches, search);
    if (!selected) return {
      matches: matches.map(({ customerName, seller }) => ({ customerName, seller })),
      clarification: matches.length ? "Precisar el cliente antes de cotizar." : "No hay un cliente accesible con ese nombre.",
    };
    // The write path also reactivates customers. A preview must only read.
    const { rows: [customer] } = await queryWithCompanyContext<{
      price_list_name: string | null; receipt_type: string | null; notes: string | null;
    }>(session.companyId, `
      SELECT price_list_name, receipt_type, notes FROM clients WHERE empresa_id = $1 AND id = $2::uuid
    `, [session.companyId, selected.customerId], { cache: false });
    if (!customer?.price_list_name?.trim()) return { clarification: "Falta la lista asignada al cliente." };
    const products = await findProducts(session.companyId, items);
    if (!products.length) return { clarification: "No se encontraron los productos activos. Verificar nombres o códigos sin sustituir medidas." };
    const lists = Object.keys(products[0].prices).filter(name => samePriceListName(name, customer.price_list_name));
    if (lists.length !== 1) return { clarification: "La lista del cliente no está disponible de forma inequívoca. No usar otra lista." };
    const priceList = lists[0];
    const lines = items.map((item, index) => priceLine(item, products.filter(p => p.position === index + 1), priceList));
    const subtotal = money(lines.reduce((sum, line) => sum + ("subtotal" in line ? line.subtotal : 0), 0));
    const document = saleOrderDocument(customer.receipt_type);
    const vatRate = saleVatRateForDocument(document);
    const complete = lines.every(line => "subtotal" in line);
    const vat = complete && vatRate ? ivaAmount(subtotal, vatRate) : null;
    return {
      customerName: selected.customerName, servicePreferences: customer.notes, priceList, document, vatRate,
      lines, subtotal, complete, vat, total: vat === null ? null : money(subtotal + vat),
      sourceHref: "/orders/new",
      interpretation: "Borrador sin guardar. Precios unitarios y subtotales netos por unidad ERP, sin descuentos manuales. Si hay faltantes, subtotal es solo la parte cotizada. Total final solo con comprobante y todas las líneas resueltas.",
    };
  });
}
