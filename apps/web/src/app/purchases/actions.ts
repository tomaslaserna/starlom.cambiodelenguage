"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  assertPurchaseReceiptUploadAllowed,
  createPurchase,
  deletePurchase,
  packageReviewFromBody,
  purchaseInputFromBody,
  purchaseIdFromParam,
  requestSupplierPaymentApproval,
  reviewPurchasePackage,
  supplierPaymentFromBody,
  updatePurchaseReceiptPhoto,
  updatePurchaseStatus,
} from "@/lib/purchases";
import { imageFileFromFormData, uploadImageFile } from "@/lib/storage";
import { ApiError } from "@/lib/api-response";
import { requireApiSession } from "@/lib/route-auth";

export async function createPurchaseAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "compras", action: "crear" }]);
  const purchase = await createPurchase(
    session,
    purchaseInputFromBody({
      supplierId: formData.get("supplierId"),
      description: formData.get("description"),
      total: formData.get("total"),
      date: formData.get("date"),
      taxMode: formData.get("taxMode"),
      vatRate: formData.get("vatRate"),
      productsJson: formData.get("productsJson"),
      type: formData.get("type"),
      status: formData.get("status"),
    }),
  );
  revalidatePath("/purchases");
  revalidatePath("/stock");
  revalidatePath("/orders/new");
  revalidatePath("/quotes/new");
  revalidatePath("/purchases/replenishment");
  revalidatePath("/products");
  revalidatePath("/prices");
  revalidatePath("/billing");
  revalidatePath("/treasury/accounts-payable");
  revalidatePath("/treasury/cash-flow");
  redirect(`/purchases?view=${purchase.type === "orden_compra" ? "planificar" : "nueva"}&created=${purchase.id}`);
}

export async function updatePurchaseStatusAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "compras", action: "editar" }]);
  const id = purchaseIdFromParam(String(formData.get("id") ?? ""), "Compra");
  const status = String(formData.get("status") ?? "").trim();
  if (!status) throw new ApiError(400, "Estado invalido");
  await updatePurchaseStatus(session.companyId, id, status);
  revalidatePath("/purchases");
  revalidatePath("/purchases/replenishment");
}

export async function reviewPurchasePackageAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "compras", action: "editar" }]);
  const id = purchaseIdFromParam(String(formData.get("id") ?? ""), "Compra");
  const productIds = formData.getAll("itemProductId").map(String);
  const quantities = formData.getAll("itemQuantity").map(String);
  const arrivedItems = productIds.map((productId, index) => ({
    productId,
    quantity: quantities[index] ?? "0",
  }));
  await reviewPurchasePackage(
    session,
    id,
    packageReviewFromBody({
      action: formData.get("action"),
      failure: formData.get("failure"),
      arrivedItems,
    }),
  );
  revalidatePath("/purchases");
  revalidatePath("/stock");
  revalidatePath("/products");
  revalidatePath("/orders/new");
  revalidatePath("/quotes/new");
  revalidatePath("/purchases/replenishment");
}

export async function uploadPurchaseReceiptAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "compras", action: "editar" }]);
  const id = purchaseIdFromParam(String(formData.get("id") ?? ""), "Compra");
  await assertPurchaseReceiptUploadAllowed(session.companyId, id);
  const image = imageFileFromFormData(formData, ["foto", "file", "receipt"]);
  if (!image) throw new ApiError(400, "No se recibio ninguna imagen");
  const uploaded = await uploadImageFile({
    file: image,
    folder: "recibos",
    namePrefix: `recibo_${session.companyId}_${id}`,
  });
  await updatePurchaseReceiptPhoto(session, id, uploaded.url);
  revalidatePath("/purchases");
}

export async function deletePurchaseAction(formData: FormData) {
  try {
    const session = await requireApiSession();
    const id = purchaseIdFromParam(String(formData.get("id") ?? ""), "Compra");
    await deletePurchase(session, id);
    revalidatePath("/purchases");
    revalidatePath("/stock");
    revalidatePath("/products");
    revalidatePath("/orders/new");
    revalidatePath("/purchases/replenishment");
    revalidatePath("/treasury/accounts-payable");
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const message = encodeURIComponent(error.message.slice(0, 500));
    redirect(`/purchases?error=1&message=${message}`);
  }
}

export async function requestSupplierPaymentAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "compras", action: "editar" }]);
  const id = purchaseIdFromParam(String(formData.get("id") ?? ""), "Compra");
  await requestSupplierPaymentApproval(
    session,
    id,
    supplierPaymentFromBody({
      amount: formData.get("amount"),
      date: formData.get("date"),
      notes: formData.get("notes"),
    }),
  );
  revalidatePath("/purchases");
  revalidatePath("/admin/approvals");
  revalidatePath("/treasury/accounts-payable");
}
