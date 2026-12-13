import { localDateIso } from "./timezone.ts";
import type { CostSql } from "./cost-obligations-core.ts";
import { afterReconciliationSql } from "./treasury-cutoff.ts";

export async function lockTreasuryAccounts(tx: CostSql, companyId: number, ids: string[]) {
  const { rows } = await tx.query<{ id: string; currency: string; account_type: string }>(
    `SELECT id::text, currency, account_type FROM admin_treasury_accounts
      WHERE empresa_id=$1 AND id=ANY($2::bigint[]) AND active ORDER BY admin_treasury_accounts.id FOR UPDATE`,
    [companyId, ids],
  );
  if (rows.length !== ids.length) throw Error("Seleccioná una cuenta activa de esta empresa");
  return rows;
}

// The caller holds the account row lock through the debit and the transaction commit.
export async function assertTreasuryFunds(
  tx: CostSql,
  companyId: number,
  accountId: string,
  date: string,
  amountCents: number,
  confirmed?: boolean,
) {
  if (confirmed === true) return;
  const { rows } = await tx.query<{ sufficient: boolean }>(
    `WITH cutoffs AS (SELECT $3::date AS day UNION SELECT GREATEST($3::date,$5::date))
     SELECT bool_and((COALESCE(a.statement_balance,0) + COALESCE((
       SELECT SUM(CASE WHEN m.direction='inflow' THEN m.amount ELSE -m.amount END)
         FROM admin_treasury_movements m
        WHERE m.empresa_id=$1 AND m.account_id=$2 AND m.movement_date <= cutoffs.day
          AND ${afterReconciliationSql("m", "a")}
     ),0)) * 100 >= $4::numeric) AS sufficient
     FROM cutoffs LEFT JOIN LATERAL (
       SELECT statement_balance,reconciled_at,statement_date FROM admin_treasury_reconciliations
        WHERE empresa_id=$1 AND account_id=$2 AND statement_date <= cutoffs.day
        ORDER BY reconciled_at DESC,id DESC LIMIT 1
     ) a ON true`,
    [companyId, accountId, date, amountCents, localDateIso()],
  );
  if (!rows[0].sufficient) throw Error("Saldo insuficiente. Confirmá para dejar el saldo negativo.");
}
