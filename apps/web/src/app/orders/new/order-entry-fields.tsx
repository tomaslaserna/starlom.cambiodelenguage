"use client";
import { CustomerReputation } from "@/components/customer-reputation";
import { CustomerServiceNotes } from "@/components/customer-service-notes";
import type { Reputation } from "@/lib/customer-reputation";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Button,
  Card,
  CardContent,
  DataTable,
  DataTableBody,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  Field,
  Input,
  MoneyInput,
  SearchableSelect,
  Select,
} from "@/components/ui";
import { formatCurrency, formatNumber } from "@/lib/format";
import { DEFAULT_PRICE_LIST_NAME, priceForList, resolvePriceListName } from "@/lib/order-pricing";
import { presentationPriceForLine, presentationSuggestion } from "@/lib/presentation-pricing";
import { offerLineDiscount } from "@/lib/offer-status";
import type { PriceOffer } from "@/lib/price-offers";
import { localDateIso } from "@/lib/timezone";
import { desiredDocumentLabel, invoiceSaleOrderDocument, saleOrderDocument, saleVatRateForDocument } from "@/lib/receipt-types";
import type { OrderFormClient, OrderFormPriceList, OrderFormProduct, OrderFormSeller, OrderPriority } from "@/lib/orders";
import { defaultOrderSellerId } from "@/lib/order-seller";
import { OrderConfirmationPreview } from "@/app/orders/new/order-confirmation-preview";
import type { IvaRate } from "@/lib/order-confirmation";
import { vatAmountsFromNet } from "@/lib/vat-calculation";
import { grossMarginPercent, marginRisk } from "@/lib/sale-margin";

type OrderLineDraft = {
  productId: string;
  quantity: string;
  discount: string;
};

type OrderLineState = OrderLineDraft & {
  id: string;
};

type OccasionalLineDraft = {
  description: string;
  quantity: string;
  discount: string;
  unitCost: string;
  unitPrice: string;
};

type OccasionalLineState = OccasionalLineDraft & { id: string };

export type OrderEntryInitialValue = {
  customerId: string;
  date: string;
  observation: string;
  priceListOverride: string;
  sellerId?: string;
  desiredDocument?: string;
  priority?: OrderPriority;
  vatRate?: number;
  lines: OrderLineDraft[];
  occasionalLines?: OccasionalLineDraft[];
};

type OrderEntryFieldsProps = {
  clients: OrderFormClient[];
  scores?: Record<string, Reputation>;
  priceLists: OrderFormPriceList[];
  products: OrderFormProduct[];
  sellers: OrderFormSeller[];
  initialValue?: OrderEntryInitialValue;
  offers?: { id: string; title: string; description: string }[];
  offersEnabled?: boolean;
  offersRemaining?: number;
  comboOffers?: PriceOffer[];
  offerListNames?: string[];
  submitLabel: string;
};

const emptyLine = (): OrderLineDraft => ({ productId: "", quantity: "1", discount: "0" });
const emptyOccasionalLine = (): OccasionalLineDraft => ({ description: "", quantity: "1", discount: "0", unitCost: "", unitPrice: "" });
const roundMoney = (value: number) => Math.round(value * 100) / 100;

function numericInput(value: string, fallback = 0) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : fallback;
}

function isWholeQuantityInput(value: string) {
  return value === "" || /^\d+$/.test(value);
}

export function OrderEntryFields({
  clients,
  scores,
  priceLists,
  products,
  sellers,
  initialValue,
  offers = [],
  offersEnabled = true,
  offersRemaining = 0,
  comboOffers = [],
  offerListNames = [],
  submitLabel,
}: OrderEntryFieldsProps) {
  const [customerId, setCustomerId] = useState(initialValue?.customerId ?? "");
  const initialClient = clients.find((client) => client.id === initialValue?.customerId) ?? null;
  const [sellerId, setSellerId] = useState(
    initialValue?.sellerId || defaultOrderSellerId(initialClient, sellers),
  );
  const [draftLine, setDraftLine] = useState<OrderLineDraft>(emptyLine());
  const [lines, setLines] = useState<OrderLineState[]>(() =>
    (initialValue?.lines ?? []).map((line, index) => ({
      ...line,
      id: `order-line-${index}`,
    })),
  );
  const [occasionalLines, setOccasionalLines] = useState<OccasionalLineState[]>(() =>
    (initialValue?.occasionalLines ?? []).map((line, index) => ({ ...line, id: `occasional-line-${index}` })),
  );
  const [occasionalDraft, setOccasionalDraft] = useState<OccasionalLineDraft>(emptyOccasionalLine());
  const [showOccasional, setShowOccasional] = useState(false);
  const [date, setDate] = useState(() => initialValue?.date || localDateIso());
  const [observation, setObservation] = useState(initialValue?.observation ?? "");
  const [priceListOverride, setPriceListOverride] = useState(initialValue?.priceListOverride ?? "");
  const [requestedDocument, setRequestedDocument] = useState<"habitual" | "remito" | "factura">(
    initialValue?.desiredDocument === "remito" ? "remito" : initialValue?.desiredDocument ? "factura" : "habitual",
  );
  const [priority, setPriority] = useState<OrderPriority | "">(initialValue?.priority ?? "");
  const [setupStep, setSetupStep] = useState(initialValue ? 6 : 0);
  const [draftError, setDraftError] = useState("");
  const lineIdRef = useRef(initialValue?.lines.length ?? 0);
  const occasionalIdRef = useRef(initialValue?.occasionalLines?.length ?? 0);

  const selectedClient = clients.find((client) => client.id === customerId) ?? null;
  const productMap = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const clientOptions = useMemo(
    () =>
      clients.map((client) => ({
        value: client.id,
        label: client.name,
        description: [client.taxId, client.legalName !== client.name ? client.legalName : ""].filter(Boolean).join(" - "),
        searchText: [client.legalName, client.taxId, client.seller, client.phone].filter(Boolean).join(" "),
      })),
    [clients],
  );
  const priceListOptions = priceLists.length ? priceLists : [{ name: DEFAULT_PRICE_LIST_NAME }];
  const habitualDocument = saleOrderDocument(selectedClient?.receiptType);
  const desiredDocument = requestedDocument === "factura"
    ? invoiceSaleOrderDocument(selectedClient?.fiscalCondition, selectedClient?.receiptType)
    : requestedDocument === "remito"
      ? "remito"
      : habitualDocument;
  const vatRate: IvaRate = saleVatRateForDocument(desiredDocument) ?? 0;
  const hasConfiguredDocument = desiredDocument !== null && vatRate > 0;
  const customerPriceList = selectedClient
    ? resolvePriceListName(selectedClient.priceList, priceListOptions)
    : "";
  const activePriceList = resolvePriceListName(priceListOverride || customerPriceList, priceListOptions);
  const productOptions = useMemo(
    () =>
      products.map((product) => ({
        value: product.id,
        label: product.name,
        description: `${product.code || "Sin codigo"} - Presentación: ${product.presentationUnits} u. - Disponible: ${formatNumber(product.available)} - Precio neto: ${formatCurrency(priceForList(product.prices, activePriceList))}`,
        searchText: product.code,
        availableStock: product.available,
      })),
    [activePriceList, products],
  );

  const calculatedLines = lines
    .map((line) => {
      const product = productMap.get(line.productId);
      if (!product) return null;
      const quantity = Math.max(0, Math.trunc(numericInput(line.quantity, 0)));
      const discount = Math.min(100, Math.max(0, numericInput(line.discount, 0)));
      const pricing = presentationPriceForLine({ productCode: product.code, productUnit: product.unit, prices: product.prices, priceListName: activePriceList, presentationUnits: product.presentationUnits, quantity, discount });
      return {
        ...line,
        product,
        quantity,
        discount,
        unitPrice: pricing.effectiveUnitPrice,
        subtotal: pricing.subtotal,
        presentationPricing: pricing,
        marginPercent: grossMarginPercent(pricing.subtotal, product.cost * quantity),
      };
    })
    .filter((line): line is NonNullable<typeof line> => Boolean(line));

  const calculatedOccasionalLines = occasionalLines.map((line) => {
    const quantity = Math.max(0, Math.trunc(numericInput(line.quantity, 0)));
    const discount = Math.min(100, Math.max(0, numericInput(line.discount, 0)));
    const unitCost = roundMoney(numericInput(line.unitCost, 0));
    const unitPrice = roundMoney(numericInput(line.unitPrice, 0));
    const subtotal = roundMoney(quantity * unitPrice * (1 - discount / 100));
    return {
      ...line,
      quantity,
      discount,
      unitCost,
      unitPrice,
      subtotal,
      marginPercent: grossMarginPercent(subtotal, unitCost * quantity),
    };
  });
  const netAmount = calculatedLines.reduce((total, line) => total + line.subtotal, 0)
    + calculatedOccasionalLines.reduce((total, line) => total + line.subtotal, 0);
  const totalCost = calculatedLines.reduce((total, line) => total + line.product.cost * line.quantity, 0)
    + calculatedOccasionalLines.reduce((total, line) => total + line.unitCost * line.quantity, 0);
  const orderMarginPercent = grossMarginPercent(netAmount, totalCost);
  const lowMarginLines = [
    ...calculatedLines.map((line) => ({ ...line, name: line.product.name })),
    ...calculatedOccasionalLines.map((line) => ({ ...line, name: line.description })),
  ].filter((line) => line.quantity > 0 && marginRisk(line.marginPercent) !== "none");
  const orderMarginRisk = marginRisk(orderMarginPercent);
  const orderTotals = vatAmountsFromNet(netAmount, vatRate);
  const pricedLines = calculatedLines
    .filter((line) => line.quantity > 0)
    .map((line) => ({
      quantity: line.quantity,
      name: line.product.name,
      unitPrice: line.unitPrice,
      subtotal: line.subtotal,
    })).concat(calculatedOccasionalLines.filter((line) => line.quantity > 0).map((line) => ({
      quantity: line.quantity,
      name: line.description,
      unitPrice: line.unitPrice,
      subtotal: line.subtotal,
    })));
  const pricingSuggestions = calculatedLines.flatMap((line) => {
    const suggestion = presentationSuggestion(line.product.name, line.presentationPricing);
    return suggestion ? [suggestion] : [];
  });
  const presentationLines = calculatedLines.filter((line) => line.presentationPricing.potentialSavings > 0);
  const presentationSavingsNet = roundMoney(presentationLines.reduce(
    (total, line) => total + line.presentationPricing.savingsApplied,
    0,
  ));
  const potentialPresentationSavingsNet = roundMoney(presentationLines.reduce(
    (total, line) => total + line.presentationPricing.potentialSavings,
    0,
  ));
  const completedPresentationNet = roundMoney(
    netAmount + presentationLines.reduce(
      (total, line) => total + line.presentationPricing.completedSubtotal - line.subtotal,
      0,
    ),
  );
  const withoutPresentationNet = roundMoney(completedPresentationNet + potentialPresentationSavingsNet);
  const presentationOpportunity = potentialPresentationSavingsNet > 0 ? {
    currentSavings: vatAmountsFromNet(presentationSavingsNet, vatRate).total,
    potentialSavings: vatAmountsFromNet(potentialPresentationSavingsNet, vatRate).total,
    withPresentationsTotal: vatAmountsFromNet(completedPresentationNet, vatRate).total,
    withoutPresentationsTotal: vatAmountsFromNet(withoutPresentationNet, vatRate).total,
    items: presentationLines
      .filter((line) => line.presentationPricing.additionalQuantity > 0)
      .map((line) => ({
        productName: line.product.name,
        additionalQuantity: line.presentationPricing.additionalQuantity,
        currentUnitPrice: vatAmountsFromNet(line.presentationPricing.regularUnitPrice, vatRate).total,
        savingsUnitPrice: vatAmountsFromNet(line.presentationPricing.improvedUnitPrice, vatRate).total,
        savingsAmount: vatAmountsFromNet(line.presentationPricing.potentialSavings, vatRate).total,
      })),
  } : null;
  const draftProduct = productMap.get(draftLine.productId) ?? null;
  const draftQuantity = Math.max(0, Math.trunc(numericInput(draftLine.quantity, 0)));
  const draftDiscount = Math.min(100, Math.max(0, numericInput(draftLine.discount, 0)));
  const draftPricing = draftProduct ? presentationPriceForLine({ productCode: draftProduct.code, productUnit: draftProduct.unit, prices: draftProduct.prices, priceListName: activePriceList, presentationUnits: draftProduct.presentationUnits, quantity: draftQuantity, discount: draftDiscount }) : null;
  const draftUnitPrice = draftPricing?.effectiveUnitPrice ?? 0;
  const draftSubtotal = draftPricing?.subtotal ?? 0;
  const draftHasPrice = draftUnitPrice > 0;
  const missingDraftPrice = Boolean(draftProduct && !draftHasPrice);
  const canAddLine = Boolean(selectedClient && draftProduct && draftQuantity > 0 && draftHasPrice);
  const setupComplete = setupStep >= 6 && Boolean(selectedClient && sellerId && activePriceList && desiredDocument && date && priority);
  const canSubmit = Boolean(selectedClient)
    && (calculatedLines.some((line) => line.quantity > 0) || calculatedOccasionalLines.some((line) => line.quantity > 0))
    && hasConfiguredDocument
    && setupComplete
    && (initialValue?.vatRate === undefined || initialValue.vatRate > 0);

  const payload: Array<Record<string, string | number>> = calculatedLines.map((line) => ({
    productId: line.product.id,
    quantity: line.quantity,
    discount: line.discount,
  }));
  payload.push(...calculatedOccasionalLines.map((line) => ({
    type: "occasional",
    description: line.description,
    quantity: line.quantity,
    discount: line.discount,
    unitCost: line.unitCost,
    unitPrice: line.unitPrice,
  })));

  const occasionalCost = numericInput(occasionalDraft.unitCost, 0);
  const occasionalPrice = numericInput(occasionalDraft.unitPrice, 0);
  const occasionalMargin = occasionalPrice > 0
    ? ((occasionalPrice - occasionalCost) / occasionalPrice) * 100
    : 0;

  function addOccasionalLine() {
    const description = occasionalDraft.description.trim();
    const quantity = numericInput(occasionalDraft.quantity, 0);
    if (!selectedClient || !description || description.length > 180 || !Number.isInteger(quantity)
      || quantity <= 0 || occasionalDraft.unitCost === "" || occasionalCost < 0 || occasionalPrice <= 0) {
      setDraftError("Elegí un cliente y completá nombre, cantidad, costo y precio del artículo ocasional.");
      return;
    }
    setOccasionalLines((current) => [...current, {
      ...occasionalDraft,
      id: `occasional-line-${occasionalIdRef.current++}`,
      description,
    }]);
    setOccasionalDraft(emptyOccasionalLine());
    setShowOccasional(false);
    setDraftError("");
  }

  function updateDraftLine(next: Partial<OrderLineDraft>) {
    setDraftError("");
    setDraftLine((current) => ({ ...current, ...next }));
  }

  function addDraftLine() {
    if (!canAddLine) {
      setDraftError(
        !selectedClient
          ? "Selecciona un cliente antes de agregar productos."
          : !draftProduct
            ? "Selecciona un producto."
            : draftQuantity <= 0
              ? "La cantidad debe ser mayor a cero."
              : `El producto no tiene precio para la lista ${activePriceList}.`,
      );
      return;
    }
    setLines((current) => [
      ...current,
      {
        id: `order-line-${lineIdRef.current++}`,
        productId: draftLine.productId,
        quantity: String(draftQuantity),
        discount: String(draftDiscount),
      },
    ]);
    setDraftLine(emptyLine());
    setDraftError("");
  }

  function applyOffer(offer: PriceOffer) {
    const items = offer.items
      .map((item) => {
        const product = products.find((candidate) => candidate.id === item.productId);
        if (!product) return null;
        const price = priceForList(product.prices, activePriceList);
        return price > 0 ? { productId: product.id, quantity: item.quantity, price } : null;
      })
      .filter((item): item is { productId: string; quantity: number; price: number } => item !== null);
    if (items.length === 0) {
      setDraftError(`Los productos de la oferta "${offer.name}" no tienen precio en la lista ${activePriceList}.`);
      return;
    }
    const baseTotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const discount = offerLineDiscount(offer, baseTotal);
    setLines((current) => [
      ...current,
      ...items.map((item) => ({
        id: `order-line-${lineIdRef.current++}`,
        productId: item.productId,
        quantity: String(item.quantity),
        discount: String(discount),
      })),
    ]);
    setDraftError("");
  }

  function addDraftLineOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    addDraftLine();
  }

  function updateLine(index: number, next: Partial<OrderLineDraft>) {
    setLines((current) => current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...next } : line)));
  }

  function removeLine(index: number) {
    setLines((current) => current.filter((_, lineIndex) => lineIndex !== index));
  }

  return (
    <div className="grid gap-4">
      <CustomerServiceNotes notes={selectedClient?.serviceNotes} />
      <input name="productsJson" type="hidden" value={JSON.stringify(payload)} />
      <input name="customerId" type="hidden" value={customerId} />
      <input name="sellerId" type="hidden" value={sellerId} />
      <input name="date" type="hidden" value={date} />
      <input name="observation" type="hidden" value={observation} />
      <input name="priceListOverride" type="hidden" value={activePriceList} />
      <input name="requestedDocument" type="hidden" value={requestedDocument === "habitual" ? "" : requestedDocument} />
      <input name="priority" type="hidden" value={priority} />

      <Card className="overflow-visible shadow-none">
        <CardContent className="grid gap-5 p-5">
          <div>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-black">Datos obligatorios del pedido</h2>
              <span className="rounded-full bg-[#e8f0ff] px-3 py-1 text-xs font-black text-[#1d4ed8]">
                {Math.min(setupStep + 1, 6)} de 6
              </span>
            </div>
            <p className="mt-1 text-sm text-[color:var(--muted)]">Respondé cada pregunta para habilitar la carga de productos.</p>
          </div>

          {setupStep === 0 ? (
            <Field htmlFor="order-customer" label="1. ¿Para qué cliente es el pedido?" required>
              <SearchableSelect
                id="order-customer"
                options={clientOptions}
                placeholder="Seleccionar cliente"
                required
                value={customerId}
                onChange={(nextCustomerId) => {
                  const nextClient = clients.find((client) => client.id === nextCustomerId) ?? null;
                  setCustomerId(nextCustomerId);
                  setSellerId(defaultOrderSellerId(nextClient, sellers));
                  setPriceListOverride(resolvePriceListName(nextClient?.priceList, priceListOptions));
                  setRequestedDocument("habitual");
                }}
              />
            </Field>
          ) : null}

          {setupStep === 1 ? (
            <Field htmlFor="order-seller" label="2. ¿Qué vendedor cerró la venta?" required>
              <Select id="order-seller" required value={sellerId} onChange={(event) => setSellerId(event.target.value)}>
                <option value="">Seleccionar vendedor</option>
                {sellers.map((seller) => <option key={seller.id} value={seller.id}>{seller.name}</option>)}
              </Select>
              <div className="mt-1 text-xs text-[color:var(--muted)]">
                Se propone el vendedor propio del cliente. El vendedor a cargo del mantenimiento no recibe esta venta.
              </div>
            </Field>
          ) : null}

          {setupStep === 2 ? (
            <Field htmlFor="order-price-list" label="3. ¿Qué precio corresponde?" required>
              <Select id="order-price-list" value={activePriceList} onChange={(event) => setPriceListOverride(event.target.value)}>
                {priceListOptions.map((option) => <option key={option.name} value={option.name}>{option.name}</option>)}
              </Select>
              {selectedClient && scores && <CustomerReputation value={scores[selectedClient.id]} />}
              {customerPriceList ? <div className="mt-1 text-xs text-[color:var(--muted)]">Acuerdo del cliente: {customerPriceList}.</div> : null}
            </Field>
          ) : null}

          {setupStep === 3 ? (
            <Field htmlFor="order-document" label="4. ¿Qué comprobante lleva?" required>
              <Select id="order-document" value={requestedDocument} onChange={(event) => setRequestedDocument(event.target.value as "habitual" | "remito" | "factura")}>
                <option value="habitual">Habitual: {habitualDocument ? desiredDocumentLabel(habitualDocument) : "sin configurar"}</option>
                <option value="remito">Remito</option>
                <option value="factura">Factura</option>
              </Select>
              <div className="mt-1 text-xs text-[color:var(--muted)]">
                {desiredDocument ? `${desiredDocumentLabel(desiredDocument)} · IVA ${String(vatRate).replace(".", ",")}%` : "El cliente no tiene comprobante configurado."}
              </div>
              <div className="mt-1 text-xs text-[color:var(--muted)]">
                El comprobante habitual es solo una sugerencia: podés elegir factura o remito para este pedido.
              </div>
            </Field>
          ) : null}

          {setupStep === 4 ? (
            <Field htmlFor="order-date" label="5. ¿Cuál es la fecha estimada de entrega?" required>
              <Input id="order-date" required type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
          ) : null}

          {setupStep === 5 ? (
            <Field htmlFor="order-priority" label="6. ¿Cuál es la urgencia del pedido?" required>
              <Select id="order-priority" required value={priority} onChange={(event) => setPriority(event.target.value as OrderPriority)}>
                <option value="">Seleccionar urgencia</option>
                <option value="baja">Baja</option>
                <option value="media">Media</option>
                <option value="alta">Alta</option>
              </Select>
            </Field>
          ) : null}

          {setupComplete ? (
            <div className="grid gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm md:grid-cols-2 xl:grid-cols-6">
              <div><span className="block text-xs font-semibold text-emerald-800">Cliente</span><b>{selectedClient?.name}</b> {selectedClient && scores && <CustomerReputation value={scores[selectedClient.id]} />}</div>
              <div><span className="block text-xs font-semibold text-emerald-800">Vendedor propio</span><b>{sellers.find((seller) => seller.id === sellerId)?.name ?? "-"}</b></div>
              <div><span className="block text-xs font-semibold text-emerald-800">Precio</span><b>{activePriceList}</b></div>
              <div><span className="block text-xs font-semibold text-emerald-800">Comprobante</span><b>{desiredDocument ? desiredDocumentLabel(desiredDocument) : "-"}</b></div>
              <div><span className="block text-xs font-semibold text-emerald-800">Entrega estimada</span><b>{date}</b></div>
              <div><span className="block text-xs font-semibold text-emerald-800">Urgencia</span><b className="capitalize">{priority}</b></div>
            </div>
          ) : null}

          <div className="flex justify-between gap-3">
            <Button disabled={setupStep === 0} type="button" variant="secondary" onClick={() => setSetupStep((current) => Math.max(0, current - 1))}>Anterior</Button>
            {!setupComplete ? (
              <Button
                disabled={
                  (setupStep === 0 && !customerId)
                  || (setupStep === 1 && !sellerId)
                  || (setupStep === 2 && !activePriceList)
                  || (setupStep === 3 && !desiredDocument)
                  || (setupStep === 4 && !date)
                  || (setupStep === 5 && !priority)
                }
                type="button"
                onClick={() => setSetupStep((current) => Math.min(6, current + 1))}
              >
                {setupStep === 5 ? "Habilitar productos" : "Continuar"}
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={() => setSetupStep(0)}>Editar respuestas</Button>
            )}
          </div>
        </CardContent>
      </Card>

      {setupComplete ? <>

      <Card className="overflow-visible shadow-none">
        <CardContent className="grid gap-4 p-4">
          <div className="grid gap-3 rounded-md border border-[color:var(--border)] bg-white p-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-amber-950">Artículo ocasional · solo para este pedido</p>
                  <p className="text-xs text-amber-900">Figura en el remito y en la ganancia, pero no se incorpora al catálogo ni al stock.</p>
                </div>
                <Button size="sm" type="button" variant="secondary" onClick={() => setShowOccasional((current) => !current)}>
                  {showOccasional ? "Cancelar" : "+ Agregar artículo ocasional"}
                </Button>
              </div>
              {showOccasional ? (
                <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_90px_130px_130px_130px_auto] xl:items-end">
                  <Field htmlFor="occasional-name" label="Nombre en el remito">
                    <Input id="occasional-name" maxLength={180} value={occasionalDraft.description} onChange={(event) => setOccasionalDraft((current) => ({ ...current, description: event.target.value }))} />
                  </Field>
                  <Field htmlFor="occasional-quantity" label="Cantidad">
                    <Input id="occasional-quantity" type="number" min="1" step="1" value={occasionalDraft.quantity} onChange={(event) => {
                      if (isWholeQuantityInput(event.target.value)) setOccasionalDraft((current) => ({ ...current, quantity: event.target.value }));
                    }} />
                  </Field>
                  <Field htmlFor="occasional-cost" label="Costo neto/u.">
                    <MoneyInput id="occasional-cost" min="0" value={occasionalDraft.unitCost} onValueChange={(unitCost) => setOccasionalDraft((current) => ({ ...current, unitCost }))} />
                  </Field>
                  <Field htmlFor="occasional-margin" label="Margen bruto %">
                    <Input id="occasional-margin" type="number" min="0" max="89.99" step="0.01" value={occasionalDraft.unitPrice ? roundMoney(occasionalMargin) : ""} onChange={(event) => {
                      const margin = Number(event.target.value);
                      if (event.target.value === "" || !Number.isFinite(margin) || margin < 0 || margin >= 90) return;
                      setOccasionalDraft((current) => ({ ...current, unitPrice: String(roundMoney(numericInput(current.unitCost, 0) / (1 - margin / 100))) }));
                    }} />
                  </Field>
                  <Field htmlFor="occasional-price" label="Precio neto/u.">
                    <MoneyInput id="occasional-price" min="0.01" value={occasionalDraft.unitPrice} onValueChange={(unitPrice) => setOccasionalDraft((current) => ({ ...current, unitPrice }))} />
                  </Field>
                  <Button type="button" disabled={!selectedClient || !occasionalDraft.description.trim() || occasionalDraft.unitCost === "" || occasionalPrice <= 0} onClick={addOccasionalLine}>
                    Agregar
                  </Button>
                  <p className="text-xs text-amber-900 md:col-span-2 xl:col-span-6">Podés indicar el margen para calcular el precio, o escribir directamente el precio neto. No se reserva ni descuenta stock.</p>
                </div>
              ) : null}
            </div>
            <div data-order-line-composer className="grid grid-cols-2 gap-3 xl:grid-cols-[minmax(280px,1fr)_120px_120px] xl:items-end 2xl:grid-cols-[minmax(320px,1fr)_120px_120px_130px_130px_auto]">
              <Field className="col-span-2 min-w-0 xl:col-span-1" htmlFor="order-product-draft" label="Producto">
                <SearchableSelect
                  className="w-full"
                  id="order-product-draft"
                  options={productOptions}
                  placeholder="Seleccionar producto"
                  compactOptions
                  value={draftLine.productId}
                  onChange={(productId) => updateDraftLine({ productId })}
                />
              </Field>
              <Field htmlFor="order-quantity-draft" label="Cant.">
                <Input
                  className="w-full"
                  id="order-quantity-draft"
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
                  onKeyDown={addDraftLineOnEnter}
                />
              </Field>
              <Field htmlFor="order-discount-draft" label="Desc. %">
                <Input
                  className="w-full"
                  id="order-discount-draft"
                  max="100"
                  min="0"
                  step="0.01"
                  type="number"
                  value={draftLine.discount}
                  onChange={(event) => updateDraftLine({ discount: event.target.value })}
                  onKeyDown={addDraftLineOnEnter}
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
              <span>Presentación: {draftProduct ? `${draftProduct.presentationUnits} u.` : "-"}</span>
              <span>Lista: {activePriceList}</span>
              <span>Enter en cantidad o descuento agrega el producto.</span>
            </div>

            {comboOffers.length > 0 ? (
              <div className="border-t border-[color:var(--border)] pt-3">
                {offerListNames.includes(activePriceList) ? (
                  <details className="relative">
                    <summary className="inline-flex h-9 cursor-pointer list-none items-center rounded-[9px] border border-[#d9e2ef] bg-white px-3 text-sm font-bold text-[#2563eb] hover:border-[#2563eb]">
                      ＋ Agregar oferta
                    </summary>
                    <div className="absolute z-20 mt-2 grid max-h-72 w-80 gap-1 overflow-y-auto rounded-[10px] border border-[#d9e2ef] bg-white p-2 shadow-[var(--shadow-lg)]">
                      {comboOffers.map((offer) => (
                        <button
                          className="rounded-md px-3 py-2 text-left text-sm hover:bg-[#f1f5f9]"
                          key={offer.id}
                          onClick={() => applyOffer(offer)}
                          type="button"
                        >
                          <div className="font-bold text-[#0f172a]">{offer.name}</div>
                          <div className="text-xs text-[color:var(--muted)]">
                            {offer.items.map((item) => `${formatNumber(item.quantity)}× ${item.productName}`).join(", ")}
                          </div>
                        </button>
                      ))}
                    </div>
                  </details>
                ) : (
                  <p className="erp-text-caption text-[color:var(--muted)]">
                    La lista <b>{activePriceList}</b> no admite ofertas.
                  </p>
                )}
              </div>
            ) : null}
            {draftError || missingDraftPrice ? (
              <div className="text-sm font-semibold text-[color:var(--danger)]" role="alert">
                {draftError || `El producto no tiene precio para la lista ${activePriceList}.`}
              </div>
            ) : null}
          </div>

          <div data-mobile-order-lines className="grid gap-3 sm:hidden">
            {calculatedLines.length === 0 && calculatedOccasionalLines.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[color:var(--border)] px-4 py-7 text-center text-sm font-semibold text-[color:var(--muted)]">Sin productos</div>
            ) : null}
            {calculatedLines.map((line, index) => (
              <article className="grid gap-3 rounded-xl border border-[color:var(--border)] bg-white p-4 shadow-sm" key={line.id}>
                <div className="min-w-0">
                  <h3 className="font-bold leading-snug text-[color:var(--foreground)]">{line.product.name}</h3>
                  <p className="mt-1 text-xs text-[color:var(--muted)]">{line.product.code || "-"} · Presentación {line.product.presentationUnits} u. · Disponible {formatNumber(line.product.available)}</p>
                  {line.presentationPricing.appliesImprovedPrice ? <p className="mt-1 text-xs font-semibold text-emerald-700">{line.presentationPricing.improvedQuantity} u. a L1{line.presentationPricing.regularQuantity > 0 ? ` + ${line.presentationPricing.regularQuantity} u. a L2` : ""}</p> : null}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cantidad"><Input aria-label={`Cantidad ${line.product.name}`} className="w-full text-right" inputMode="numeric" min="1" step="1" type="number" value={line.quantity} onChange={(event) => { if (isWholeQuantityInput(event.target.value)) updateLine(index, { quantity: event.target.value }); }} /></Field>
                  <Field label="Descuento %"><Input aria-label={`Descuento ${line.product.name}`} className="w-full text-right" max="100" min="0" step="0.01" type="number" value={line.discount} onChange={(event) => updateLine(index, { discount: event.target.value })} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-[color:var(--panel-subtle)] p-3">
                  <div><p className="erp-text-caption font-semibold text-[color:var(--muted)]">Unitario neto</p><p className="mt-1 font-mono text-sm font-bold">{formatCurrency(line.unitPrice)}</p></div>
                  <div className="text-right"><p className="erp-text-caption font-semibold text-[color:var(--muted)]">Subtotal neto</p><p className="mt-1 font-mono text-sm font-black">{formatCurrency(line.subtotal)}</p></div>
                </div>
                <Button className="w-full" size="sm" type="button" variant="secondary" onClick={() => removeLine(index)}>Quitar artículo</Button>
              </article>
            ))}
            {calculatedOccasionalLines.map((line, index) => (
              <article className="grid gap-3 rounded-xl border border-amber-200 bg-white p-4 shadow-sm" key={line.id}>
                <div><h3 className="font-bold leading-snug">{line.description}</h3><p className="mt-1 text-xs font-semibold text-amber-700">Artículo ocasional · sin catálogo ni stock</p></div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cantidad"><Input aria-label={`Cantidad ${line.description}`} className="w-full text-right" inputMode="numeric" min="1" step="1" type="number" value={line.quantity} onChange={(event) => { if (isWholeQuantityInput(event.target.value)) setOccasionalLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item)); }} /></Field>
                  <Field label="Descuento %"><Input aria-label={`Descuento ${line.description}`} className="w-full text-right" max="100" min="0" step="0.01" type="number" value={line.discount} onChange={(event) => setOccasionalLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, discount: event.target.value } : item))} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-3 rounded-lg bg-amber-50 p-3">
                  <div><p className="erp-text-caption font-semibold text-amber-800">Unitario neto</p><p className="mt-1 font-mono text-sm font-bold">{formatCurrency(line.unitPrice)}</p></div>
                  <div className="text-right"><p className="erp-text-caption font-semibold text-amber-800">Subtotal neto</p><p className="mt-1 font-mono text-sm font-black">{formatCurrency(line.subtotal)}</p></div>
                </div>
                <Button className="w-full" size="sm" type="button" variant="secondary" onClick={() => setOccasionalLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Quitar artículo</Button>
              </article>
            ))}
          </div>

          <div className="hidden sm:block">
          <DataTable caption="Productos del pedido" minWidth="760px" tableLabel="Productos del pedido">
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
                {calculatedLines.length === 0 && calculatedOccasionalLines.length === 0 ? (
                  <DataTableRow>
                    <DataTableCell className="py-6 text-center text-[color:var(--muted)]" colSpan={6}>
                      Sin productos
                    </DataTableCell>
                  </DataTableRow>
                ) : (
                  <>
                  {calculatedLines.map((line, index) => (
                    <DataTableRow key={line.id}>
                      <DataTableCell>
                        <div className="max-w-[360px] truncate font-semibold">{line.product.name}</div>
                        <div className="text-xs text-[color:var(--muted)]">
                          {line.product.code || "-"} - Presentación {line.product.presentationUnits} u. - Disp. {formatNumber(line.product.available)}
                        </div>
                        {line.presentationPricing.appliesImprovedPrice ? (
                          <div className="mt-1 text-xs font-semibold text-emerald-700">
                            {line.presentationPricing.improvedQuantity} u. a L1{line.presentationPricing.regularQuantity > 0 ? ` + ${line.presentationPricing.regularQuantity} u. a L2` : ""}
                          </div>
                        ) : null}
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
                  ))}
                  {calculatedOccasionalLines.map((line, index) => (
                    <DataTableRow key={line.id}>
                      <DataTableCell>
                        <div className="max-w-[360px] truncate font-semibold">{line.description}</div>
                        <div className="text-xs font-semibold text-amber-700">Artículo ocasional · sin catálogo ni stock</div>
                      </DataTableCell>
                      <DataTableCell align="right">
                        <Input
                          aria-label={`Cantidad ${line.description}`}
                          className="ml-auto w-24 text-right"
                          inputMode="numeric"
                          min="1"
                          step="1"
                          type="number"
                          value={line.quantity}
                          onChange={(event) => {
                            if (isWholeQuantityInput(event.target.value)) {
                              setOccasionalLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item));
                            }
                          }}
                        />
                      </DataTableCell>
                      <DataTableCell align="right">
                        <Input
                          aria-label={`Descuento ${line.description}`}
                          className="ml-auto w-24 text-right"
                          max="100"
                          min="0"
                          step="0.01"
                          type="number"
                          value={line.discount}
                          onChange={(event) => setOccasionalLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, discount: event.target.value } : item))}
                        />
                      </DataTableCell>
                      <DataTableCell align="right" className="whitespace-nowrap font-mono font-semibold">{formatCurrency(line.unitPrice)}</DataTableCell>
                      <DataTableCell align="right" className="whitespace-nowrap font-mono font-bold">{formatCurrency(line.subtotal)}</DataTableCell>
                      <DataTableCell align="right">
                        <Button size="sm" type="button" variant="secondary" onClick={() => setOccasionalLines((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Quitar</Button>
                      </DataTableCell>
                    </DataTableRow>
                  ))}
                  </>
                )}
            </DataTableBody>
          </DataTable>
          </div>
          {presentationOpportunity ? (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-emerald-950" role="status">
              <div className="font-black">Ahorro por presentaciones</div>
              {presentationOpportunity.items.map((item) => (
                <p className="mt-2 text-sm" key={item.productName}>
                  Sumando <b>{item.additionalQuantity} {item.additionalQuantity === 1 ? "unidad" : "unidades"}</b> de {item.productName}, ahorra <b>{formatCurrency(item.savingsAmount)}</b>. Precio actual <span className="line-through">{formatCurrency(item.currentUnitPrice)}</span> → <b>{formatCurrency(item.savingsUnitPrice)}</b>.
                </p>
              ))}
              <div className="mt-4 grid gap-2 border-t border-emerald-200 pt-3 text-sm sm:grid-cols-2">
                <div>Total sin ahorro <b>{formatCurrency(presentationOpportunity.withoutPresentationsTotal)}</b></div>
                <div>Total con ahorro <b>{formatCurrency(presentationOpportunity.withPresentationsTotal)}</b></div>
                <div>Ahorro potencial <b>{formatCurrency(presentationOpportunity.potentialSavings)}</b></div>
                <div>Ahorro actual <b>{formatCurrency(presentationOpportunity.currentSavings)}</b></div>
              </div>
            </div>
          ) : null}
          {lowMarginLines.length > 0 ? (
            <div
              className={`rounded-lg border p-4 ${orderMarginRisk === "critical" ? "border-red-300 bg-red-50 text-red-950" : "border-amber-300 bg-amber-50 text-amber-950"}`}
              role="alert"
            >
              <div className="font-black">
                {orderMarginRisk === "critical" ? "Margen crítico" : "Margen potencialmente bajo"} · pedido {orderMarginPercent.toFixed(1).replace(".", ",")}%
              </div>
              <p className="mt-1 text-sm">
                La venta se puede registrar igualmente. Revisá precio, descuento y lista antes de continuar.
              </p>
              <ul className="mt-2 grid gap-1 text-sm">
                {lowMarginLines.map((line) => (
                  <li key={line.id}>
                    <b>{line.name}</b>: {line.marginPercent.toFixed(1).replace(".", ",")}% de margen
                    {line.discount > 0 ? ` · ${line.discount}% de descuento` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(260px,1fr)_320px]">
        <Field htmlFor="order-observation" label="Observacion">
          <textarea
            className="erp-text-body-sm min-h-24 rounded-[var(--radius-md)] border border-[color:var(--border)] bg-[color:var(--field)] px-3 py-2 text-[color:var(--foreground)] shadow-[var(--shadow-control)] outline-none focus:border-[color:var(--accent)]"
            id="order-observation"
            suppressHydrationWarning
            value={observation}
            onChange={(event) => setObservation(event.target.value)}
          />
        </Field>
        <div className="rounded-lg border border-[color:var(--border)] bg-white p-4">
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <span className="erp-text-body-sm text-[color:var(--muted)]">Subtotal neto</span>
              <span className="font-mono font-bold">{formatCurrency(orderTotals.net)}</span>
            </div>
            {hasConfiguredDocument ? (
              <div className="flex items-center justify-between">
                <span className="erp-text-body-sm text-[color:var(--muted)]">
                  IVA {String(vatRate).replace(".", ",")}%
                </span>
                <span className="font-mono font-bold">{formatCurrency(orderTotals.vat)}</span>
              </div>
            ) : (
              <div className="flex items-center justify-between text-[color:var(--danger)]">
                <span className="erp-text-body-sm font-semibold">IVA pendiente</span>
                <span className="erp-text-body-sm font-semibold">Configurar cliente</span>
              </div>
            )}
            <div className="border-t border-[color:var(--border)] pt-3">
              <div className="flex items-center justify-between">
                <span className="erp-text-body font-black">Total final</span>
                <span className="font-mono text-xl font-black">
                  {hasConfiguredDocument ? formatCurrency(orderTotals.total) : "—"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <OrderConfirmationPreview
        address={selectedClient?.address ?? ""}
        businessName={selectedClient?.name ?? ""}
        deliveryDate={date}
        lines={calculatedLines
          .filter((line) => line.quantity > 0)
          .map((line) => ({ quantity: line.quantity, name: line.product.name }))
          .concat(calculatedOccasionalLines.filter((line) => line.quantity > 0).map((line) => ({ quantity: line.quantity, name: line.description })))}
        offers={offers}
        pricedLines={pricedLines}
        offersEnabled={offersEnabled}
        offersRemaining={offersRemaining}
        phone={selectedClient?.phone ?? ""}
        ready={canSubmit}
        ivaRate={vatRate}
        desiredDocument={desiredDocument}
        pricingSuggestions={pricingSuggestions}
        opportunity={presentationOpportunity}
      />

      <Button disabled={!canSubmit} type="submit">
        {submitLabel}
      </Button>
      </> : (
        <div className="rounded-lg border border-dashed border-[color:var(--border)] p-6 text-center text-sm text-[color:var(--muted)]">
          La carga de productos se habilita al completar las cinco preguntas.
        </div>
      )}
    </div>
  );
}
