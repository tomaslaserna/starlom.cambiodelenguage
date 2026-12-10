export type OrderSellerCustomer = {
  assignedSellerId: string;
  originSellerId: string;
};

export type OrderSellerOption = {
  id: string;
  name: string;
};

export function defaultOrderSellerId(
  customer: Pick<OrderSellerCustomer, "assignedSellerId" | "originSellerId"> | null,
  sellers: Array<Pick<OrderSellerOption, "id">>,
) {
  const activeIds = new Set(sellers.map((seller) => seller.id));
  return [customer?.assignedSellerId, customer?.originSellerId].find(
    (sellerId) => sellerId && activeIds.has(sellerId),
  ) ?? "";
}
