import { withCompanyContext } from "@/lib/db";
import { administrationSchema } from "./administration-schema";
import { readCostObligations } from "./cost-obligations-core";
export async function readMonthlyExpenseObligations(companyId: number, includeSalaries = true) {
  return withCompanyContext(companyId, async tx => {
    const schema = await administrationSchema(tx);
    if (!schema.costs) return [];
    const rows = await readCostObligations(tx, companyId, schema.sourceColumns, includeSalaries);
    return rows.filter(o => !o.cancelled);
  });
}
