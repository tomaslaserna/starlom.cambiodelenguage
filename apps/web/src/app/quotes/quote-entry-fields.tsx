"use client";

import { useMemo, useRef, useState } from "react";
import {
  Button,
  ButtonLink,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  Field,
  Input,
  SearchableSelect,
  Select,
  Textarea,
} from "@/components/ui";
import { formatCurrency, formatNumber } from "@/lib/format";
import { DEFAULT_PRICE_LIST_NAME, lineSubtotal, priceForList, quoteEditUnitPrice, resolvePriceListName, samePriceListName } from "@/lib/order-pricing";
import { presentationPriceForLine } from "@/lib/presentation-pricing";
import { CustomerServiceNotes } from "@/components/customer-service-notes";
import { desiredDocumentLabel, saleOrderDocument, saleVatRateForDocument } from "@/lib/receipt-types";
import type { OrderFormClient, OrderFormPriceList, OrderFormProduct } from "@/lib/orders";
import { vatAmountsFromNet } from "@/lib/vat-calculation";

type QuoteLineDraft = {
  productId: string;
  description?: string;
  quantity: string;
  discount: string;
  unitPrice?: string;
};

type QuoteLineState = QuoteLineDraft & {
  id: string;
};

type QuoteEntryFieldsProps = {
  clients: OrderFormClient[];
  priceLists: OrderFormPriceList[];
  products: OrderFormProduct[];
  vendors: { id: string; name: string }[];
  initialValues?: {
    customerId: string;
    customerName?: string;
    customerBusinessName?: string;
    customerTaxId?: string;
    customerVatCondition?: string;
    customerPhone?: string;
    customerAddress?: string;
    desiredDocument?: "remito" | "factura_a" | "factura_b";
    validityDays: string;
    priceListOverride: string;
    assignedSellerId?: string;
    lines: QuoteLineDraft[];
  };
  mode?: "create" | "edit";
  quoteId?: string;
};

const emptyLine = (): QuoteLineDraft => ({ productId: "", quantity: "1", discount: "0" });

function numericInput(value: string, fallback = 0) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : fallback;
}

function isWholeQuantityInput(value: string) {
  return value === "" || /^\d+$/.test(value);
}

function whatsappPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("54")) return digits;
  return `54${digits.replace(/^0+/, "")}`;
}

export function QuoteEntryFields({
  clients,
  priceLists,
  products,
  vendors,
  initialValues,
  mode = "create",
  quoteId,
}: QuoteEntryFieldsProps) {
  const isEdit = mode === "edit";
  const [customerId, setCustomerId] = useState(initialValues?.customerId ?? "");
  const [customerMode, setCustomerMode] = useState<"registered" | "prospect">(initialValues?.customerId ? "registered" : "prospect");
  const [prospectName, setProspectName] = useState(initialValues?.customerName ?? "");
  const [prospectBusinessName, setProspectBusinessName] = useState(initialValues?.customerBusinessName ?? "");
  const [prospectTaxId, setProspectTaxId] = useState(initialValues?.customerTaxId ?? "");
  const [prospectVatCondition, setProspectVatCondition] = useState(initialValues?.customerVatCondition ?? "");
  const [prospectPhone, setProspectPhone] = useState(initialValues?.customerPhone ?? "");
  const [prospectAddress, setProspectAddress] = useState(initialValues?.customerAddress ?? "");
  const [documentOverride, setDocumentOverride] = useState(initialValues?.desiredDocument ?? "remito");
  const [validityDays, setValidityDays] = useState(initialValues?.validityDays ?? "15");
  const [priceListOverride, setPriceListOverride] = useState(initialValues?.priceListOverride ?? "");
  const [assignedSellerId, setAssignedSellerId] = useState(initialValues?.assignedSellerId ?? "");
  const [draftLine, setDraftLine] = useState<QuoteLineDraft>(emptyLine());
  const [lines, setLines] = useState<QuoteLineState[]>(
    () => (initialValues?.lines ?? []).map((line, index) => ({ id: `quote-line-init-${index}`, ...line })),
  );
  const [isQuickQuoteMessageEditing, setIsQuickQuoteMessageEditing] = useState(false);
  const [quickQuoteMessageOverride, setQuickQuoteMessageOverride] = useState<{
    source: string;
    text: string;
  } | null>(null);
  const lineIdRef = useRef(0);

  const selectedClient = clients.find((client) => client.id === customerId) ?? null;
  const productMap = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const clientOptions = useMemo(
    () =>
      clients.map((client) => ({
        value: client.id,
        label: client.name,
        description: [client.taxId, client.legalName !== client.name ? client.legalName : ""].filter(Boolean).join(" - "),
        searchText: [client.legalName, client.taxId, client.phone, client.seller].filter(Boolean).join(" "),
      })),
    [clients],
  );
  const productOptions = useMemo(
    () =>
      products.map((product) => ({
        value: product.id,
        label: product.name,
        description: `${product.code || "Sin codigo"} - Disponible: ${formatNumber(product.available)}`,
        searchText: product.code,
        availableStock: product.available,
        inactive: !product.active,
      })),
    [products],
  );
  const priceListOptions = priceLists.length ? priceLists : [{ name: DEFAULT_PRICE_LIST_NAME }];
  const isProspect = customerMode === "prospect";
  const activePriceList = resolvePriceListName(priceListOverride || selectedClient?.priceList, priceListOptions);
  const originalPriceList = resolvePriceListName(initialValues?.priceListOverride, priceListOptions);
  const priceListChanged = isEdit && !samePriceListName(originalPriceList, activePriceList);
  const desiredDocument = saleOrderDocument(documentOverride || selectedClient?.receiptType);
  const vatRate = saleVatRateForDocument(desiredDocument);
  const hasConfiguredDocument = desiredDocument !== null && vatRate !== null;
  const customerReady = (isProspect ? Boolean(prospectName.trim()) : Boolean(selectedClient)) && hasConfiguredDocument;
  const quoteCustomerName = isProspect ? prospectName.trim() : (selectedClient?.name ?? "");
  const quoteCustomerPhone = isProspect ? prospectPhone : (selectedClient?.phone ?? "");

  const calculatedLines = lines
    .map((line) => {
      const product: OrderFormProduct | undefined = productMap.get(line.productId)
        ?? (!line.productId && line.description?.trim() ? {
          id: "",
          code: "",
          name: line.description,
          active: true,
          available: 0,
          presentationUnits: 0,
          cost: 0,
          prices: {},
        } : undefined);
      if (!product || !hasConfiguredDocument) return null;
      const quantity = Math.max(0, Math.trunc(numericInput(line.quantity, 0)));
      const discount = Math.min(100, Math.max(0, numericInput(line.discount, 0)));
      const frozenUnitPrice = numericInput(line.unitPrice ?? "", 0);
      const officeProduct = /^OFI-/i.test(product.code);
      const catalogUnitPrice = priceForList(product.prices, activePriceList);
      const regularPrice = officeProduct
        ? catalogUnitPrice
        : quoteEditUnitPrice({
            catalogUnitPrice,
            frozenUnitPrice,
            isCatalogProduct: Boolean(product.id),
            isEdit,
            priceListChanged,
          });
      const officePricing = officeProduct
        ? presentationPriceForLine({ productCode: product.code, productUnit: product.unit, prices: product.prices, priceListName: activePriceList, presentationUnits: product.presentationUnits, quantity, discount })
        : null;
      const unitPrice = officePricing?.effectiveUnitPrice ?? regularPrice;
      return {
        ...line,
        product,
        quantity,
        discount,
        unitPrice,
        subtotal: officePricing?.subtotal ?? lineSubtotal(unitPrice, quantity, discount),
      };
    })
    .filter((line): line is NonNullable<typeof line> => Boolean(line));

  const totalAmount = calculatedLines.reduce((total, line) => total + line.subtotal, 0);
  const missingPrices = calculatedLines.filter(line => !Number.isFinite(line.unitPrice) || line.unitPrice <= 0);
  const canSubmitQuote = customerReady && calculatedLines.length > 0 && missingPrices.length === 0;
  const quoteTotals = vatAmountsFromNet(totalAmount, vatRate ?? 0);
  const vatAmount = quoteTotals.vat;
  const quoteTotal = quoteTotals.total;
  const draftProduct = productMap.get(draftLine.productId) ?? null;
  const draftQuantity = Math.max(0, Math.trunc(numericInput(draftLine.quantity, 0)));
  const draftDiscount = Math.min(100, Math.max(0, numericInput(draftLine.discount, 0)));
  const draftUnitPrice = draftProduct && customerReady ? priceForList(draftProduct.prices, activePriceList) : 0;
  const draftSubtotal = draftProduct ? lineSubtotal(draftUnitPrice, draftQuantity, draftDiscount) : 0;
  const canAddLine = Boolean(customerReady && draftProduct && draftQuantity > 0 && Number.isFinite(draftUnitPrice) && draftUnitPrice > 0);
  const payload = calculatedLines.map((line) => ({
    productId: line.product.id,
    name: line.product.name,
    quantity: line.quantity,
    discount: line.discount,
    unitPrice: line.unitPrice,
  }));
  const canComposeQuickQuote = Boolean(canSubmitQuote && quoteTotal > 0);
  const generatedQuickQuoteText = customerReady
    ? [
        `Hola ${quoteCustomerName}, te paso presupuesto rapido de Starlim:`,
        "",
        ...calculatedLines.map(
          (line) =>
            `- ${formatNumber(line.quantity)} x ${line.product.name}: ${formatCurrency(line.subtotal)}`,
        ),
        "",
        `Lista: ${activePriceList}`,
        `Subtotal neto: ${formatCurrency(totalAmount)}`,
        `IVA ${String(vatRate ?? 0).replace(".", ",")}%: ${formatCurrency(vatAmount)}`,
        `Total final: ${formatCurrency(quoteTotal)}`,
        "Precios netos con IVA discriminado.",
        `Vigencia: ${validityDays || "15"} dias`,
      ].join("\n")
    : "";
  const quickQuoteText =
    quickQuoteMessageOverride?.source === generatedQuickQuoteText
      ? quickQuoteMessageOverride.text
      : generatedQuickQuoteText;
  const canSendQuickQuote = Boolean(canComposeQuickQuote && quickQuoteText.trim());
  const quickQuotePhone = customerReady ? whatsappPhone(quoteCustomerPhone) : "";
  const quickQuoteHref = canSendQuickQuote
    ? quickQuotePhone
      ? `https://wa.me/${quickQuotePhone}?text=${encodeURIComponent(quickQuoteText)}`
      : `https://wa.me/?text=${encodeURIComponent(quickQuoteText)}`
    : "";

  function updateDraftLine(next: Partial<QuoteLineDraft>) {
    setDraftLine((current) => ({ ...current, ...next }));
  }

  function addDraftLine() {
    if (!canAddLine) return;
    setLines((current) => [
      ...current,
      {
        id: `quote-line-${lineIdRef.current++}`,
        productId: draftLine.productId,
        quantity: String(draftQuantity),
        discount: String(draftDiscount),
        unitPrice: String(draftUnitPrice),
      },
    ]);
    setDraftLine(emptyLine());
  }

  function updateLine(index: number, next: Partial<QuoteLineDraft>) {
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...next } : line)));
  }

  function removeLine(index: number) {
    setLines((current) => current.filter((_, lineIndex) => lineIndex !== index));
  }

  return (
    <div className="grid gap-4">
      {!isProspect && <CustomerServiceNotes notes={selectedClient?.serviceNotes} />}
      {isEdit && quoteId ? <input name="quoteId" type="hidden" value={quoteId} /> : null}
      <input name="productsJson" type="hidden" value={JSON.stringify(payload)} />
      <input name="priceListOverride" type="hidden" value={activePriceList} />
      <input name="validityDays" type="hidden" value={validityDays} />
      <input name="desiredDocument" type="hidden" value={desiredDocument ?? "remito"} />
      {missingPrices.length ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Hay productos sin precio vigente en la lista elegida: {missingPrices.map(line => line.product.name).join(", ")}. Cambiá de lista o quitalos para continuar.</p> : null}
      {customerReady && draftProduct && draftUnitPrice <= 0 ? <p role="alert" className="text-sm text-amber-900">Este producto no tiene precio vigente en la lista elegida.</p> : null}
      {isEdit ? (
        <div className="rounded-lg border border-[color:var(--success)]/35 bg-[color:var(--success-subtle)] px-4 py-3 text-sm font-semibold text-[color:var(--success)]">
          {priceListChanged
            ? `Se recalcularon los artículos con ${activePriceList}. Revisá el nuevo total antes de guardar.`
            : "Los precios originales permanecen congelados. Si cambiás la lista, se recalcularán los artículos y el total."}
        </div>
      ) : null}
      {isProspect ? <input name="customerId" type="hidden" value="" /> : null}
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" variant={customerMode === "registered" ? "primary" : "secondary"} onClick={() => setCustomerMode("registered")}>
          Cliente registrado
        </Button>
        <Button type="button" variant={customerMode === "prospect" ? "primary" : "secondary"} onClick={() => setCustomerMode("prospect")}>
          Cliente nuevo / prospecto
        </Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(280px,1fr)_150px_210px]">
        {customerMode === "registered" ? <Field htmlFor="quote-customer" label="Cliente cargado" required>
          <SearchableSelect
            id="quote-customer"
            name="customerId"
            options={clientOptions}
            placeholder="Buscar cliente cargado"
            required
            value={customerId}
            onChange={(nextCustomerId) => {
              const nextClient = clients.find((client) => client.id === nextCustomerId) ?? null;
              setCustomerId(nextCustomerId);
              setPriceListOverride(resolvePriceListName(nextClient?.priceList, priceListOptions));
              setDocumentOverride(saleOrderDocument(nextClient?.receiptType) ?? "remito");
            }}
          />
        </Field> : <Field htmlFor="quote-prospect-name" label="Nombre del prospecto" required>
          <Input id="quote-prospect-name" name="customerName" placeholder="Nombre o comercio" required value={prospectName} onChange={(event) => setProspectName(event.target.value)} />
        </Field>}
        <Field htmlFor="quote-validity" label="Vigencia">
          <Input
            id="quote-validity"
            max="365"
            min="1"
            step="1"
            type="number"
            value={validityDays}
            onChange={(event) => setValidityDays(event.target.value)}
          />
        </Field>
        <div className="rounded-lg border border-[color:var(--border)] bg-[color:var(--panel-subtle)] px-3 py-2">
          <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Comprobante e IVA</div>
          <Select aria-label="Comprobante estimado" value={desiredDocument ?? "remito"} onChange={(event) => setDocumentOverride(event.target.value as "remito" | "factura_a" | "factura_b")}>
            <option value="remito">Remito · IVA 10,5%</option>
            <option value="factura_a">Factura A · IVA 21%</option>
            <option value="factura_b">Factura B · IVA 21%</option>
          </Select>
        </div>
      </div>

      <Field htmlFor="quote-assigned-seller" label="Asignar a">
        <Select
          id="quote-assigned-seller"
          name="assignedSellerId"
          value={assignedSellerId}
          onChange={(event) => setAssignedSellerId(event.target.value)}
        >
          <option value="">Todos los vendedores</option>
          {assignedSellerId && !vendors.some((vendor) => vendor.id === assignedSellerId) ? (
            <option value={assignedSellerId}>Vendedor asignado</option>
          ) : null}
          {vendors.map((vendor) => (
            <option key={vendor.id} value={vendor.id}>{vendor.name}</option>
          ))}
        </Select>
      </Field>

      {isProspect ? (
        <div className="grid gap-3 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel-subtle)] p-4 md:grid-cols-2 xl:grid-cols-3">
          <Field htmlFor="quote-prospect-business" label="Razón social (opcional)"><Input id="quote-prospect-business" name="customerBusinessName" value={prospectBusinessName} onChange={(event) => setProspectBusinessName(event.target.value)} /></Field>
          <Field htmlFor="quote-prospect-tax" label="CUIT/DNI (opcional)"><Input id="quote-prospect-tax" name="customerTaxId" value={prospectTaxId} onChange={(event) => setProspectTaxId(event.target.value)} /></Field>
          <Field htmlFor="quote-prospect-vat" label="Condición IVA (opcional)"><Input id="quote-prospect-vat" name="customerVatCondition" value={prospectVatCondition} onChange={(event) => setProspectVatCondition(event.target.value)} /></Field>
          <Field htmlFor="quote-prospect-phone" label="Teléfono (opcional)"><Input id="quote-prospect-phone" name="customerPhone" value={prospectPhone} onChange={(event) => setProspectPhone(event.target.value)} /></Field>
          <Field htmlFor="quote-prospect-address" label="Dirección (opcional)"><Input id="quote-prospect-address" name="customerAddress" value={prospectAddress} onChange={(event) => setProspectAddress(event.target.value)} /></Field>
          <Field htmlFor="quote-prospect-price-list" label="Lista de precios"><Select id="quote-prospect-price-list" value={activePriceList} onChange={(event) => setPriceListOverride(event.target.value)}>{priceListOptions.map((option) => <option key={option.name} value={option.name}>{option.name}</option>)}</Select></Field>
        </div>
      ) : selectedClient ? (
        <div className="grid gap-3 rounded-lg border border-[color:var(--border)] bg-[color:var(--panel-subtle)] p-4 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Razon social</div>
            <div className="erp-text-body-sm font-bold">{selectedClient.legalName || selectedClient.name}</div>
          </div>
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">CUIT/DNI</div>
            <div className="erp-text-body-sm font-mono font-bold">{selectedClient.taxId || "-"}</div>
          </div>
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Condicion IVA</div>
            <div className="erp-text-body-sm font-bold">{selectedClient.fiscalCondition || "-"}</div>
          </div>
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Comprobante</div>
            <div className="erp-text-body-sm font-bold">
              {desiredDocument ? desiredDocumentLabel(desiredDocument) : "Sin configurar"}
            </div>
          </div>
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Telefono</div>
            <div className="erp-text-body-sm font-bold">{selectedClient.phone || "-"}</div>
          </div>
          <div>
            <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Direccion</div>
            <div className="erp-text-body-sm font-bold">{selectedClient.address || "-"}</div>
          </div>
          <Field htmlFor="quote-price-list" label="Lista de precios">
            <Select
              id="quote-price-list"
              value={activePriceList}
              onChange={(event) => setPriceListOverride(event.target.value)}
            >
              {priceListOptions.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.name}
                </option>
              ))}
            </Select>
            {selectedClient.priceList && selectedClient.priceList !== activePriceList ? (
              <div className="mt-1 text-xs text-[color:var(--muted)]">
                Sugerida por cliente: {activePriceList}
              </div>
            ) : null}
          </Field>
        </div>
      ) : null}

      <div className="grid gap-4 rounded-lg border border-[color:var(--border)] bg-white p-4">
        <div className="grid gap-3 rounded-md border border-[color:var(--border)] bg-white p-4">
          <div data-quote-line-composer className="grid grid-cols-2 gap-3 xl:grid-cols-[minmax(320px,1fr)_120px_120px_130px_130px_auto] xl:items-end">
            <Field className="col-span-2 min-w-0 xl:col-span-1" htmlFor="quote-product-draft" label="Producto">
              <SearchableSelect
                className="w-full"
                id="quote-product-draft"
                options={productOptions}
                placeholder="Seleccionar producto"
                value={draftLine.productId}
                onChange={(productId) => updateDraftLine({ productId })}
              />
            </Field>
            <Field htmlFor="quote-quantity-draft" label="Cant.">
              <Input
                className="w-full"
                id="quote-quantity-draft"
                inputMode="numeric"
                min="1"
                step="1"
                type="number"
                value={draftLine.quantity}
                onChange={(event) => {
                  if (isWholeQuantityInput(event.target.value)) {
                    updateDraftLine({ quantity: event.target.value });
                  }
                }}
              />
            </Field>
            <Field htmlFor="quote-discount-draft" label="Desc. %">
              <Input
                className="w-full"
                id="quote-discount-draft"
                max="100"
                min="0"
                step="0.01"
                type="number"
                value={draftLine.discount}
                onChange={(event) => updateDraftLine({ discount: event.target.value })}
              />
            </Field>
            <div>
              <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Unitario neto</div>
              <div className="erp-text-body-sm min-h-[var(--control-height-md)] content-center font-mono font-bold">
                {formatCurrency(draftUnitPrice)}
              </div>
            </div>
            <div>
              <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Subtotal neto</div>
              <div className="erp-text-body-sm min-h-[var(--control-height-md)] content-center font-mono font-bold">
                {formatCurrency(draftSubtotal)}
              </div>
            </div>
            <Button className="col-span-2 w-full whitespace-nowrap xl:col-span-1 xl:w-auto" disabled={!canAddLine} type="button" onClick={addDraftLine}>
              Agregar
            </Button>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[color:var(--muted)]">
            <span>Disponible: {draftProduct ? formatNumber(draftProduct.available) : "-"}</span>
            <span>Lista: {activePriceList}</span>
          </div>
        </div>

        <div data-mobile-quote-lines className="grid gap-3 sm:hidden">
          {calculatedLines.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[color:var(--border)] px-4 py-7 text-center text-sm font-semibold text-[color:var(--muted)]">
              Sin productos
            </div>
          ) : calculatedLines.map((line, index) => (
            <article className="grid gap-3 rounded-xl border border-[color:var(--border)] bg-white p-4 shadow-sm" key={line.id}>
              <div className="min-w-0">
                <h3 className="font-bold leading-snug text-[color:var(--foreground)]">{line.product.name}</h3>
                <p className="mt-1 text-xs text-[color:var(--muted)]">
                  {line.product.id
                    ? `${line.product.code || "-"} · Disponible ${formatNumber(line.product.available)}`
                    : "Artículo ocasional · sin control de stock"}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Cantidad">
                  <Input
                    aria-label={`Cantidad ${line.product.name}`}
                    className="w-full text-right"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    type="number"
                    value={line.quantity}
                    onChange={(event) => {
                      if (isWholeQuantityInput(event.target.value)) {
                        updateLine(index, { quantity: event.target.value });
                      }
                    }}
                  />
                </Field>
                <Field label="Descuento %">
                  <Input
                    aria-label={`Descuento ${line.product.name}`}
                    className="w-full text-right"
                    max="100"
                    min="0"
                    step="0.01"
                    type="number"
                    value={line.discount}
                    onChange={(event) => updateLine(index, { discount: event.target.value })}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-[color:var(--panel-subtle)] p-3">
                <div>
                  <p className="erp-text-caption font-semibold text-[color:var(--muted)]">Unitario neto</p>
                  <p className="mt-1 font-mono text-sm font-bold">{formatCurrency(line.unitPrice)}</p>
                </div>
                <div className="text-right">
                  <p className="erp-text-caption font-semibold text-[color:var(--muted)]">Subtotal neto</p>
                  <p className="mt-1 font-mono text-sm font-black">{formatCurrency(line.subtotal)}</p>
                </div>
              </div>
              <Button className="w-full" size="sm" type="button" variant="secondary" onClick={() => removeLine(index)}>
                Quitar artículo
              </Button>
            </article>
          ))}
        </div>

        <div className="hidden sm:block">
        <DataTable caption="Productos del presupuesto" minWidth="760px" tableLabel="Productos del presupuesto">
          <DataTableHeader>
            <DataTableRow className="hover:bg-transparent">
              <DataTableHead>Producto</DataTableHead>
              <DataTableHead align="right">Cant.</DataTableHead>
              <DataTableHead align="right">Desc.</DataTableHead>
              <DataTableHead align="right">Unitario neto</DataTableHead>
              <DataTableHead align="right">Subtotal neto</DataTableHead>
              <DataTableHead align="right">Accion</DataTableHead>
            </DataTableRow>
          </DataTableHeader>
          <DataTableBody>
              {calculatedLines.length === 0 ? (
                <DataTableRow>
                  <DataTableCell className="py-6 text-center text-[color:var(--muted)]" colSpan={6}>
                    Sin productos
                  </DataTableCell>
                </DataTableRow>
              ) : (
                calculatedLines.map((line, index) => (
                  <DataTableRow key={line.id}>
                    <DataTableCell>
                      <div className="max-w-[360px] truncate font-semibold">{line.product.name}</div>
                      <div className="text-xs text-[color:var(--muted)]">
                        {line.product.id
                          ? `${line.product.code || "-"} - Disp. ${formatNumber(line.product.available)}`
                          : "Articulo ocasional - sin control de stock"}
                      </div>
                    </DataTableCell>
                    <DataTableCell align="right">
                      <Input
                        aria-label={`Cantidad ${line.product.name}`}
                        className="ml-auto w-24 text-right"
                        inputMode="numeric"
                        min="1"
                        step="1"
                        type="number"
                        value={line.quantity}
                        onChange={(event) => {
                          if (isWholeQuantityInput(event.target.value)) {
                            updateLine(index, { quantity: event.target.value });
                          }
                        }}
                      />
                    </DataTableCell>
                    <DataTableCell align="right">
                      <Input
                        aria-label={`Descuento ${line.product.name}`}
                        className="ml-auto w-24 text-right"
                        max="100"
                        min="0"
                        step="0.01"
                        type="number"
                        value={line.discount}
                        onChange={(event) => updateLine(index, { discount: event.target.value })}
                      />
                    </DataTableCell>
                    <DataTableCell align="right" className="whitespace-nowrap font-mono font-semibold">
                      {formatCurrency(line.unitPrice)}
                    </DataTableCell>
                    <DataTableCell align="right" className="whitespace-nowrap font-mono font-bold">
                      {formatCurrency(line.subtotal)}
                    </DataTableCell>
                    <DataTableCell align="right">
                      <Button size="sm" type="button" variant="secondary" onClick={() => removeLine(index)}>
                        Quitar
                      </Button>
                    </DataTableCell>
                  </DataTableRow>
                ))
              )}
          </DataTableBody>
        </DataTable>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(260px,1fr)_320px]">
        <div className="rounded-lg border border-[color:var(--border)] bg-[color:var(--panel-subtle)] p-4">
          <div className="erp-text-caption font-semibold text-[color:var(--muted)]">Vendedor</div>
          <div className="erp-text-body-sm font-bold">
            {selectedClient?.seller || "-"}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--border)] bg-white p-4">
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <span className="erp-text-body-sm text-[color:var(--muted)]">Subtotal neto</span>
              <span className="font-mono font-bold">{formatCurrency(totalAmount)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="erp-text-body-sm text-[color:var(--muted)]">
                {vatRate ? `IVA ${String(vatRate).replace(".", ",")}%` : "IVA pendiente"}
              </span>
              <span className="font-mono font-bold">{formatCurrency(vatAmount)}</span>
            </div>
            <div className="border-t border-[color:var(--border)] pt-3">
              <div className="flex items-center justify-between">
                <span className="erp-text-body font-black">Total</span>
                <span className="font-mono text-xl font-black">{formatCurrency(quoteTotal)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {isQuickQuoteMessageEditing && canComposeQuickQuote ? (
        <div
          className="grid gap-3 rounded-[var(--radius-md)] border border-[color:var(--border)] bg-[color:var(--panel-subtle)] p-4"
          id="quick-quote-whatsapp-editor"
        >
          <Field
            description="Podes ajustar el texto antes de abrir WhatsApp. Los importes y productos no cambian en el presupuesto formal."
            htmlFor="quick-quote-whatsapp-message"
            label="Mensaje de WhatsApp"
          >
            <Textarea
              id="quick-quote-whatsapp-message"
              rows={9}
              value={quickQuoteText}
              onChange={(event) =>
                setQuickQuoteMessageOverride({
                  source: generatedQuickQuoteText,
                  text: event.target.value,
                })
              }
            />
          </Field>
          <div className="flex justify-end">
            <Button
              disabled={quickQuoteMessageOverride === null}
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => setQuickQuoteMessageOverride(null)}
            >
              Restablecer mensaje automatico
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col justify-end gap-2 sm:flex-row sm:flex-wrap">
        {isEdit ? (
          <>
            <ButtonLink href="/quotes" variant="secondary">Cancelar</ButtonLink>
            <Button disabled={!canSubmitQuote} type="submit">
              Guardar cambios
            </Button>
          </>
        ) : (
          <>
            <Button
              aria-controls="quick-quote-whatsapp-editor"
              aria-expanded={isQuickQuoteMessageEditing}
              disabled={!canComposeQuickQuote}
              type="button"
              variant="secondary"
              onClick={() => setIsQuickQuoteMessageEditing((current) => !current)}
            >
              {isQuickQuoteMessageEditing ? "Ocultar mensaje" : "Editar mensaje"}
            </Button>
            {canSendQuickQuote ? (
              <ButtonLink href={quickQuoteHref} prefetch={false} rel="noreferrer" target="_blank" variant="outline">
                WhatsApp rapido
              </ButtonLink>
            ) : (
              <Button disabled type="button" variant="outline">WhatsApp rapido</Button>
            )}
            <Button disabled={!canSubmitQuote} type="submit">
              Crear presupuesto formal
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
