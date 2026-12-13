import type { AuthSession } from "@/lib/auth";
import {
  ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
  ADMIN_METRICS_READ_PERMISSION,
  ADMIN_SALARIES_READ_PERMISSION,
  ADMIN_TREASURY_READ_PERMISSION,
  sessionAllows,
} from "@/lib/route-auth";

export function costPaymentsEnabled() {
  return process.env.COST_OBLIGATIONS_ENABLED === "true";
}

export async function canAccessCostPayments(session: AuthSession) {
  if (!costPaymentsEnabled()) return false;

  const allowed = await Promise.all([
    ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION,
    ADMIN_METRICS_READ_PERMISSION,
    ADMIN_SALARIES_READ_PERMISSION,
    ADMIN_TREASURY_READ_PERMISSION,
  ].map((permission) => sessionAllows(session, [permission])));
  return allowed.every(Boolean);
}
