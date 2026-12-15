import type { ContractMaterializationResult, ContractRow } from "./administration-contracts";

export function contractAttention(
  contract: ContractRow,
  today: string,
  blocked?: NonNullable<ContractMaterializationResult["blocked"]>[number],
) {
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 30);
  const through = limit.toISOString().slice(0, 10);
  const active = contract.status === "active";
  const end = contract.endDate ?? contract.schedule.at(-1)?.dueDate;
  const endingSoon = active && end != null && end >= today && end <= through;
  const incomplete = contract.status === "draft" || (active && !contract.counterparty.trim() && !contract.supplierId);
  const ungenerated = active && contract.schedule.find((item) => item.status === "scheduled" && item.dueDate <= through);
  const issue = blocked?.message ?? (ungenerated ? `Cuota ${ungenerated.number} sin generar. Revisá los datos y el período de la cuota.` : undefined);
  return { endingSoon, incomplete, issue, needsAttention: endingSoon || incomplete || Boolean(issue) };
}
