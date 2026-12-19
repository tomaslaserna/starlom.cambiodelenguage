import type { CostObligation } from './cost-obligations-core';
import { administrationSchemaSql, type AdministrationSchema } from "./administration-schema";
import { assertAdministrationWrite } from './cost-obligations-core';
import { queryWithCompanyContext, withCompanyContext } from '@/lib/db';
import { ApiError } from '@/lib/api-response';
import { applyMonthlyCostCommand, canonicalSalaryCostId, importMonthlyCostSource, restoreErpCostState, type CostCommand, type MonthlyCostSource } from './monthly-cost-erp-domain';
import { monthlyCostSourceSql } from './monthly-cost-source-sql';
import { readCostMonth } from './monthly-costs';
import { readMonthlyExpenseObligations } from './cost-obligations';

export async function readMonthlyCostLedger(companyId:number) {
 const table=await queryWithCompanyContext<{available:boolean}>(companyId,"SELECT to_regclass('public.admin_monthly_cost_ledger') IS NOT NULL AS available",[],{cache:false});
 if(!table.rows[0]?.available)return null;
 const result=await queryWithCompanyContext<{state:unknown;source_snapshot:MonthlyCostSource}>(companyId,'SELECT state, source_snapshot FROM admin_monthly_cost_ledger WHERE empresa_id=$1',[companyId],{cache:false});
 if(!result.rows[0])return null;
 const state=restoreErpCostState(JSON.stringify(result.rows[0].state));
 if(state.companyId!==companyId)throw new ApiError(409,'La configuración no pertenece a esta empresa');
 return {state,source:result.rows[0].source_snapshot};
}
export async function readMonthlyCostSource(companyId:number,month:string) {
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))throw new ApiError(400,'Mes inválido');
 const r=await queryWithCompanyContext<{source:MonthlyCostSource}>(companyId,monthlyCostSourceSql,[companyId,month],{cache:false});
 return r.rows[0].source;
}
export async function initializeMonthlyCostLedger(companyId:number,userId:string,month:string) {
 if(process.env.MONTHLY_COST_LEDGER_ENABLED!=='true')throw new ApiError(409,'La integración mensual todavía no está habilitada');
 if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))throw new ApiError(400,'Mes inválido');
 return withCompanyContext(companyId,async client=>{
  await client.query('SELECT pg_advisory_xact_lock(71624,$1::integer)',[companyId]);
  const exists=await client.query('SELECT empresa_id FROM admin_monthly_cost_ledger WHERE empresa_id=$1',[companyId]);
  if(exists.rows.length)throw new ApiError(409,'La integración ya fue iniciada. Actualizá la pantalla');
  const closed=await client.query("SELECT 1 FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND status='closed' AND month>=($2||'-01')::date LIMIT 1",[companyId,month]);
  if(closed.rows.length)throw new ApiError(409,'El inicio debe ser posterior a los meses ya cerrados');
  const source=await client.query<{source:MonthlyCostSource}>(monthlyCostSourceSql,[companyId,month]);
  const state=importMonthlyCostSource(source.rows[0].source);
  await client.query('INSERT INTO admin_monthly_cost_ledger(empresa_id,state,source_snapshot,updated_by) VALUES($1,$2::jsonb,$3::jsonb,$4::uuid)',[companyId,JSON.stringify(state),JSON.stringify(source.rows[0].source),userId]);
  return state;
 });
}
export async function mutateMonthlyCostLedger(companyId:number,userId:string,command:CostCommand) {
 if(process.env.MONTHLY_COST_LEDGER_ENABLED!=='true')throw new ApiError(409,'La integración mensual todavía no está habilitada');
 return withCompanyContext(companyId,async client=>{
  await assertAdministrationWrite(client,companyId,command.month);
  const r=await client.query<{state:unknown}>('SELECT state FROM admin_monthly_cost_ledger WHERE empresa_id=$1 FOR UPDATE',[companyId]);
  if(!r.rows[0])throw new ApiError(409,'Primero iniciá la integración mensual');
  const state=restoreErpCostState(JSON.stringify(r.rows[0].state));
  if(state.companyId!==companyId)throw new ApiError(409,'Empresa inválida');
  let next;
  try {next=applyMonthlyCostCommand(state,command,userId);}catch(e){throw new ApiError(409,e instanceof Error?e.message:'Cambio inválido');}
  const closedMonths=await client.query<{month:string}>("SELECT to_char(month,'YYYY-MM') AS month FROM admin_finance_monthly_closures WHERE empresa_id=$1 AND status='closed' AND month>=($2||'-01')::date",[companyId,command.month]);
  for(const closed of closedMonths.rows){
    if(closed.month<state.baselineMonth)continue;
    if(JSON.stringify(readCostMonth(state,closed.month))!==JSON.stringify(readCostMonth(next,closed.month)))throw new ApiError(409,'El cambio afectaría un mes cerrado. Elegí un mes posterior.');
  }
  if(process.env.COST_OBLIGATIONS_ENABLED==='true'){
   // Contract obligations are backed by installment snapshots, never by editable cost versions.
   const linked=await client.query<{cost_id:string;month:string;amount_cents:string}>(
    `SELECT cost_id,month,COALESCE(source_total_cents,amount_cents)::text AS amount_cents
     FROM admin_cost_obligations WHERE empresa_id=$1 AND cancelled_at IS NULL AND cost_id NOT LIKE 'contract:%'`,[companyId]);
   for(const o of linked.rows){const row=readCostMonth(next,o.month).rows.find(r=>r.id===o.cost_id);if(!row||row.totalCents!==Number(o.amount_cents))throw new ApiError(409,'Este mes ya tiene una obligación programada. Aplicá el cambio desde un mes posterior.');}
  }
  await client.query('UPDATE admin_monthly_cost_ledger SET state=$2::jsonb,updated_by=$3::uuid,updated_at=now() WHERE empresa_id=$1',[companyId,JSON.stringify(next),userId]);
  return next;
 });
}
export async function assertLegacyCostWritable(companyId:number) {
 if(await readMonthlyCostLedger(companyId))throw new ApiError(409,'Los costos tienen versiones mensuales. Usá Administración → Costos por mes para conservar los históricos.');
}
// The obligation supplies cancellation state only. Settlement never changes accrual.
const contractCentsSql = `CASE i.treatment WHEN 'expense' THEN i.amount_cents
  WHEN 'debt_amortization' THEN i.interest_cents ELSE 0 END`;
const contractSourceSql = `FROM admin_contract_installments i
  JOIN admin_cost_obligations o ON o.empresa_id=i.empresa_id AND o.id=i.obligation_id
    AND o.cancelled_at IS NULL AND i.status NOT IN ('cancelled','replaced')`;

export async function hasContractInstallments(companyId: number, accountingOnly = false) {
  const { rows } = await queryWithCompanyContext<AdministrationSchema>(companyId,
    administrationSchemaSql, [], { cache: false });
  const schema = rows[0];
  return accountingOnly ? schema.obligations && schema.installments : schema.contracts;
}

export async function contractCostCents(companyId: number, month: string, endExclusive?: string) {
  if (!await hasContractInstallments(companyId, true)) return 0;
  const { rows } = await queryWithCompanyContext<{ cents: string }>(companyId,
    `SELECT COALESCE(SUM(${contractCentsSql}),0)::text AS cents ${contractSourceSql}
     WHERE i.empresa_id=$1 AND i.currency='ARS'
       AND ${endExclusive ? "i.period >= $2 AND i.period < $3" : "i.period = $2"}`,
    endExclusive ? [companyId, month, endExclusive] : [companyId, month], { cache: false });
  const cents = Number(rows[0].cents);
  if (!Number.isSafeInteger(cents)) throw new ApiError(409, "Total de contratos fuera del rango admitido");
  return cents;
}

export async function readContractCostItems(companyId: number, month: string) {
  if (!await hasContractInstallments(companyId, true)) return [];
  const { rows } = await queryWithCompanyContext<{
    contractId: string; installmentId: string; installmentNumber: number; name: string;
    treatment: "expense" | "debt_amortization"; currency: string; totalCents: number;
  }>(companyId,
    `SELECT i.contract_id AS "contractId", i.id AS "installmentId", i.installment_number AS "installmentNumber",
       c.name, i.treatment, i.currency, (${contractCentsSql})::float8 AS "totalCents"
     ${contractSourceSql}
     JOIN admin_contracts c ON c.empresa_id=i.empresa_id AND c.id=i.contract_id
     WHERE i.empresa_id=$1 AND i.period=$2 AND (${contractCentsSql}) > 0
     ORDER BY i.due_date, c.name, i.id`, [companyId, month], { cache: false });
  return rows;
}

export async function monthlyCostTotals(companyId:number,month:string) {
 const ledger=await readMonthlyCostLedger(companyId);
 if(!ledger||month<ledger.state.baselineMonth)return null;
 const detail=readCostMonth(ledger.state,month);
 const contracts=await contractCostCents(companyId,month);
 const salaries=detail.rows.filter(r=>r.source==='salary').reduce((s,r)=>s+r.totalCents,0);
 const expenses=detail.rows.filter(r=>r.source==='expense').reduce((s,r)=>s+r.totalCents,contracts);
 return {total:(detail.totalCents+contracts)/100,salaries:salaries/100,expenses:expenses/100,pending:detail.pending};
}

// Read-only estimate: changing a cost never creates a salary payment.
export async function monthlyPayrollPayables(companyId:number,month:string,knownObligations?:CostObligation[]) {
 const ledger=await readMonthlyCostLedger(companyId);
 if(!ledger||month<ledger.state.baselineMonth)return null;
 const paid=await queryWithCompanyContext<{id:string;employee:string;paid:string}>(companyId,`
  WITH monthly_movements AS (
   SELECT * FROM admin_sueldo_movimientos
   WHERE empresa_id=$1 AND periodo>=($2||'-01')::date AND periodo<($2||'-01')::date+INTERVAL '1 month'
     AND tipo IN ('pago','retiro')
  )
  SELECT COALESCE(c.id::text,'') AS id,
         COALESCE(NULLIF(BTRIM(MAX(to_jsonb(p)->>'full_name')),''), NULLIF(BTRIM(MAX(to_jsonb(p)->>'username')),''),
                  NULLIF(BTRIM(MAX(to_jsonb(c)->>'employee_name')),''), 'Empleado #'||c.id::text) AS employee,
         COALESCE(SUM(m.monto),0)::text AS paid
  FROM admin_sueldos_config c FULL JOIN monthly_movements m
   ON m.empresa_id=c.empresa_id AND c.profile_id IS NOT NULL AND m.profile_id=c.profile_id
  LEFT JOIN profiles p ON p.id=COALESCE(c.profile_id,m.profile_id)
  WHERE COALESCE(c.empresa_id,m.empresa_id)=$1 GROUP BY c.id,p.id`,[companyId,month],{cache:false});
 const obligations=knownObligations ?? await readMonthlyExpenseObligations(companyId);
 const payments=new Map(paid.rows.map(r=>[`salary:${r.id}`,Number(r.paid)]));
 const normalized=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('es');
 const paymentsByEmployee=new Map<string,number>();
 for(const row of paid.rows) {
  const key=normalized(row.employee),amount=Number(row.paid);
  paymentsByEmployee.set(key,Math.max(paymentsByEmployee.get(key)??0,amount));
 }
 return readCostMonth(ledger.state,month).rows.filter(r=>r.source==='salary' && r.status==='included' && !obligations.some(o=>canonicalSalaryCostId(ledger.state,o.costId)===r.id&&o.month===month)).map(r=>{
  const total=r.amountCents/100,payment=payments.get(r.id)??paymentsByEmployee.get(normalized(r.name))??0;
  return {id:r.id.slice(7),employee:r.name,total,paid:payment,balance:Math.max(0,Math.round((total-payment)*100)/100)};
 });
}

export async function monthlyCostAdjustment(companyId:number,from:string,toExclusive:string) {
 const ledger=await readMonthlyCostLedger(companyId);
 const contracts=await contractCostCents(companyId,from.slice(0,7),toExclusive.slice(0,7))/100;
 const delta={total:contracts,salaries:0,expenses:contracts};
 if(!ledger)return delta;
 const legacy=importMonthlyCostSource(ledger.source);
 let month=from.slice(0,7)>ledger.state.baselineMonth?from.slice(0,7):ledger.state.baselineMonth;
 for(let guard=0;month<toExclusive.slice(0,7)&&guard<1200;guard++) {
  const current=readCostMonth(ledger.state,month),old=readCostMonth(legacy,month);
  const payroll=ledger.source.salaries.filter(s=>s.active).reduce((a,s)=>a+s.monthly+(s.bonus?s.monthly/12:0)+s.monthly*s.chargesPercent/100,0);
  const oldExpenses=old.rows.filter(r=>r.source==='expense').reduce((a,r)=>a+r.totalCents,0)/100;
  const newExpenses=current.rows.filter(r=>r.source==='expense').reduce((a,r)=>a+r.totalCents,0)/100;
  const newPayroll=current.rows.filter(r=>r.source==='salary').reduce((a,r)=>a+r.totalCents,0)/100;
  delta.salaries+=newPayroll-payroll;delta.expenses+=newExpenses-oldExpenses;
  const date=new Date(`${month}-01T12:00:00Z`);date.setUTCMonth(date.getUTCMonth()+1);month=date.toISOString().slice(0,7);
 }
 delta.total=delta.salaries+delta.expenses;return delta;
}
