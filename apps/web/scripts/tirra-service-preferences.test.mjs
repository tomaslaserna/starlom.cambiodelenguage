import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);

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
async function formPage(file,role){
 const clients=[{id:'assigned',serviceNotes:'Preferencia asignada'},{id:'other',serviceNotes:'Otra preferencia'}];
 const noop=()=>null;
 const aliases={
  '@/components/module-page':{ModulePage:'module-page'},
  '@/components/ui':{ButtonLink:'button-link',Card:'card',CardContent:'card-content',PageHeader:'page-header',StatusBadge:'status-badge'},
  '@/app/orders/new/order-entry-fields':{OrderEntryFields:'order-entry-fields'},
  '@/app/orders/order-entry-form':{OrderEntryForm:'order-entry-form'},
  '@/app/orders/new/actions':{createOrderAction:noop},
  '@/app/orders/[id]/edit/actions':{updateLoadedOrderAction:noop},
  '@/app/orders/new/adjustment-actions':{createSalesAdjustmentAction:noop},
  '@/app/orders/new/sales-adjustment-fields':{SalesAdjustmentFields:'sales-adjustment-fields'},
  '@/lib/auth':{requireStaffSession:async()=>({companyId:1,role}),normalizeRole:x=>x},
  '@/lib/customer-access':{filterCustomerAccess:async(_session,list)=>list.filter(c=>c.id==='assigned')},
  '@/lib/customer-reputation':{customerReputations:async()=>({})},
  '@/lib/month-range':{currentMonth:()=> '2026-12'},
  '@/lib/offers':{listActiveOffers:async()=>[]},
  '@/lib/orders':{getOrderFormData:async()=>({clients,products:[],priceLists:[]}),getOrder:async()=>({id:'order',customerId:'assigned',vatRate:21,orderStatus:'cargado',lines:[]})},
  '@/lib/price-offers':{listPriceOffers:async()=>[]},
  '@/lib/pricing':{listPriceListParameters:async()=>[]},
  '@/lib/page-auth':{requirePagePermission:async()=>{}},
  '@/lib/profitability':{getBreakEvenStatus:async()=>({reached:false,remaining:10})},
  '@/lib/route-auth':{sessionAllows:async()=>true,ORDERS_CREATE_PERMISSION:{resource:'pedidos',action:'crear'},SALES_OPERATE_PERMISSION:{resource:'ventas',action:'operar'}},
  '@/lib/sales-documents':{},'@/lib/timezone':{localDateIso:()=> '2026-12-09'},
  '@/lib/order-status':{orderStatusLabel:x=>x},'@/lib/sale-commercial-code':{formatSaleCommercialCode:()=> 'P-1'},'@/lib/request-body':{uuidParam:x=>x},
 };
 const accessJs=ts.transpileModule(readFileSync(new URL('../src/lib/customer-access.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const access={exports:{}};
 const accessAliases={...aliases,'@/lib/api-response':{ApiError:Error},'@/lib/db':{queryWithCompanyContext:async()=>({rows:[{id:'assigned'}]})},'@/lib/route-auth':{...aliases['@/lib/route-auth'],isFullAccessRole:r=>r==='administrador'}};
 Function('require','module','exports',accessJs)(key=>accessAliases[key]??require(key),access,access.exports);
 aliases['@/lib/customer-access']=access.exports;
 const js=ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;const m={exports:{}};
 Function('require','module','exports',js)(key=>aliases[key]??require(key),m,m.exports);
 const tree=await m.exports.default({searchParams:Promise.resolve({}),params:Promise.resolve({id:'order'})});
 function find(node){if(!node)return null;if(Array.isArray(node)){for(const child of node){const result=find(child);if(result)return result;}return null;}if(node.type==='order-entry-fields')return node.props;return find(node.props?.children);}
 return find(tree);
}

test('los formularios entregan las observaciones con el alcance vigente de alta y edición',async()=>{
 for(const role of ['administrador','vendedor','operador']){
  const created=await formPage('../src/app/orders/new/page.tsx',role);
  assert.deepEqual(created.clients.map(c=>c.id),['assigned','other']);
  assert.equal(created.clients[0].serviceNotes,'Preferencia asignada');
  const edited=await formPage('../src/app/orders/[id]/edit/page.tsx',role);
  assert.deepEqual(edited.clients.map(c=>c.id),['assigned','other']);
  assert.equal(edited.clients[0].serviceNotes,'Preferencia asignada');
 }
});
