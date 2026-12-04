import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';

function reader(allowed){
 let queries=0;
 const aliases={
  '@/lib/stock-balance-sql':{stockMovementDeltaSql:()=> 'sm.quantity'},
  '@/lib/customer-access':{customerAccessIds:async()=>allowed},
  '@/lib/auth':{isStaffRole:()=>true,normalizeRole:x=>x},
  '@/lib/crm':{hasAllCustomerAccess:async()=>false,sellerCandidates:()=>['Seller']},
  '@/lib/db':{queryWithCompanyContext:async(_company,sql,params)=>{queries++;assert.match(sql,/c\.notes AS service_notes/);assert.equal(params[1],1);return {rows:[{customer_id:'assigned',customer_name:'Cliente asignado',service_notes:'No sustituir. Magistral 500 ml.',seller:'Seller',sale_id:null}]};}},
  '@/lib/order-status':{normalizedOrderStatusSql:()=> "'entregado'"},
  '@/lib/sales-source-sql':{canonicalSalesSourceSql:()=> 'true'},
  '@/lib/month-range':{},'@/lib/sales-vat':{},'@/lib/supervisor-lab/customer-orders':{},'@/lib/accounts':{},
 };
 const js=ts.transpileModule(readFileSync(new URL('../src/lib/supervisor-lab/read-model.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const m={exports:{}};
 Function('require','module','exports',js)(key=>{if(!(key in aliases))throw Error('Alias no previsto: '+key);return aliases[key];},m,m.exports);
 return {api:m.exports,get queries(){return queries;}};
}
test('las notas no se consultan para clientes fuera de cartera de vendedor u operador',async()=>{
 for(const role of ['vendedor','operador']){
  const r=reader(['assigned']);assert.equal(await r.api.getSupervisorCustomerHistory({companyId:1,role},'foreign'),null);assert.equal(r.queries,0);
 }
 const empty=reader([]);assert.equal(await empty.api.getSupervisorCustomerHistory({companyId:1,role:'operador'},'assigned'),null);assert.equal(empty.queries,0);
});
test('las preferencias llegan al contexto de un cliente autorizado aunque no tenga compras',async()=>{
 const r=reader(['assigned']);const result=await r.api.getSupervisorCustomerHistory({companyId:1,role:'operador'},'assigned');assert.equal(result.serviceNotes,'No sustituir. Magistral 500 ml.');assert.deepEqual(result.purchases,[]);
});
test('los formularios de alta y edición filtran clientes antes de enviar observaciones al navegador',()=>{
 for(const file of ['../src/app/orders/new/page.tsx','../src/app/orders/[id]/edit/page.tsx']){
  const source=readFileSync(new URL(file,import.meta.url),'utf8');assert.match(source,/clients=\{await filterCustomerAccess\(session, formData\.clients\)\}/);
 }
});
