export type OrderSellerCustomer = {
  originSellerId: string;
};

export type OrderSellerOption = {
  id: string;
  name: string;
};

export function defaultOrderSellerId(
  customer: Pick<OrderSellerCustomer, "originSellerId"> | null,
  sellers: Array<Pick<OrderSellerOption, "id">>,
) {
  const activeIds = new Set(sellers.map((seller) => seller.id));
  const sellerId = customer?.originSellerId ?? "";
  return activeIds.has(sellerId) ? sellerId : "";
}
