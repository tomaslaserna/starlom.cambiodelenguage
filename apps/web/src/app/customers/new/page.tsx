import { CustomerCreateForm } from "./customer-create-form";
import { requireStaffSession } from "@/lib/auth";
import { customerSelfAssignment } from "@/lib/customer-access";
import { requirePagePermission } from "@/lib/page-auth";

export default async function NewCustomerPage() {
  const session = await requireStaffSession();
  await requirePagePermission(session, [{ resource: "clientes", action: "crear" }]);
  return <CustomerCreateForm selfAssignment={await customerSelfAssignment(session)} />;
}
