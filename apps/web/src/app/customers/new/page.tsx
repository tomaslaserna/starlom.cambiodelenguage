import { CustomerCreateForm } from "./customer-create-form";
import { requireStaffSession } from "@/lib/auth";
import { customerSelfAssignment } from "@/lib/customer-access";
import { requirePagePermission } from "@/lib/page-auth";
import { normalizeCustomerPortfolio } from "@/lib/customer-segments";

export default async function NewCustomerPage({ searchParams }: { searchParams: Promise<{ portfolio?: string }> }) {
  const session = await requireStaffSession();
  await requirePagePermission(session, [{ resource: "clientes", action: "crear" }]);
  const portfolio = normalizeCustomerPortfolio((await searchParams).portfolio) ?? "mayorista";
  return <CustomerCreateForm initialPortfolio={portfolio} selfAssignment={await customerSelfAssignment(session)} />;
}
