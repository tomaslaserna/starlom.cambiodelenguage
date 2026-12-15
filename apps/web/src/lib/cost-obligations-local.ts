import {supplierFixtureSql} from './supplier-payments-fixture';
import { PGlite } from "@electric-sql/pglite";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { dailyFixtureTables, obligationFixtureSql } from "./cost-obligations-fixture";
const scope = globalThis as typeof globalThis & {
  costObligationDemo?: Promise<PGlite>;
};
export function localObligationDb() {
  if (process.env.NODE_ENV !== "development") throw Error("Local only");
  return (scope.costObligationDemo ??= (async () => {
    const dir = path.join(process.cwd(), ".local", "administration-lifecycle-pg");
    await mkdir(dir, { recursive: true });
    const db = new PGlite(dir);
    const ready = await db.query<{ ready: string | null }>(
      "SELECT to_regclass('public.admin_cost_obligations')::text AS ready",
    );
    if (!ready.rows[0]?.ready) {
      await db.exec(obligationFixtureSql);
      await db.exec(
        await readFile(
          path.resolve(
            process.cwd(),
            "../../supabase/migrations/20261124195400_monthly_cost_obligations.sql",
          ),
          "utf8",
        ),
      );
    }
    const extended = await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='admin_cost_obligations' AND column_name='salary_note'");
    if(!extended.rows.length) await db.exec(await readFile(path.resolve(process.cwd(),"../../supabase/migrations/20261125164631_administration_payment_lifecycle.sql"),"utf8"));
    const suppliers=await db.query<{ready:string|null}>("SELECT to_regclass('public.admin_supplier_payment_operations') ready");
    if(!suppliers.rows[0]?.ready){await db.exec(supplierFixtureSql);await db.exec(await readFile(path.resolve(process.cwd(),'../../supabase/migrations/20261125184912_unified_supplier_payments.sql'),'utf8'));}
    const daily = await db.query<{ready:string|null}>("SELECT to_regclass('public.admin_occasional_expenses') AS ready");
    if (!daily.rows[0].ready) {
      await db.transaction(async tx => {
        // Older persistent previews used the reduced treasury fixture.
        await tx.exec(dailyFixtureTables);
        await tx.exec(`ALTER TABLE admin_monthly_cost_ledger ADD COLUMN IF NOT EXISTS updated_by uuid,
          ADD COLUMN IF NOT EXISTS updated_at timestamptz;
          ALTER TABLE admin_treasury_accounts ADD COLUMN IF NOT EXISTS account_type text NOT NULL DEFAULT 'bank',
          ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now()`);
        for (const name of ["20261016130345_outgoing_echeqs", "20261214152010_administration_daily_workspace",
          "20261214152017_administration_treasury_account_metadata"]) {
          await tx.exec(await readFile(path.resolve(process.cwd(), `../../supabase/migrations/${name}.sql`), "utf8"));
        }
      });
    }
    return db;
  })());
}
