import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
let calls=[],drawn=[];
let payment={id:'pay',client_id:'client',status:'registrado',amount:'1000',method:'transferencia',payer_account:'Banco origen · titular cliente',destination:'Banco destino',customer_name:'Cliente',tax_id:'30123456789',payment_date:'2026-12-18',reference:'OP123',notes:'',receipt_url:'',cheque_due_date:null};
let allocations=[{document:'Factura 0002-00000130',amount:'600'},{document:'A cuenta',amount:'400'}];
const mocks={
  '@/lib/db':{queryWithCompanyContext:async(company,sql,params)=>{calls.push({company,sql,params});return {rows:/FROM payments p/.test(sql)?[payment]:allocations};}},
  '@/lib/api-response':{ApiError:class extends Error{constructor(status,msg){super(msg);this.status=status;}}},
  '@/lib/pdf/renderer':{pdfDate:x=>x,pdfMoney:x=>String(x),createPdfFile:async(filename,fn)=>{const pdf=new Proxy({}, {get:(_,key)=> (...args)=>drawn.push({key,args})});await fn({pdf});return {filename,buffer:Buffer.from('pdf')};}}
};

test('portal descarga el recibo tras el fetch sin depender de una ventana emergente',async()=>{
 const ui=readFileSync(new URL('../src/app/portal/portal-app.tsx',import.meta.url),'utf8');
 const source=ui.slice(ui.indexOf('  async function openDocument('),ui.indexOf('  async function createCheckout('));
 const js=ts.transpileModule(source+'\nexports.openDocument=openDocument;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const anchor={href:'',target:'',download:'',click(){this.clicked=true;}};const errors=[];const requests=[];let success=true;
 const m={exports:{}};
 Function('exports','session','setError','fetch','URL','document','window',js)(m.exports,{access_token:'test-session'},e=>errors.push(e),async(p,o)=>{requests.push({p,o});return {ok:success,json:async()=>({error:'No autorizado'}),blob:async()=>({})};},{createObjectURL:()=> 'blob:receipt',revokeObjectURL:()=>{}},{createElement:()=>anchor},{setTimeout:()=>{}});
 const path='/api/portal/documents/payments/44fba6bb-1295-43bb-8f37-4c24d9256bc2';
 await m.exports.openDocument(path);assert.equal(anchor.download,'recibo_pago_44fba6bb-1295-43bb-8f37-4c24d9256bc2.pdf');assert.equal(anchor.target,'');assert.equal(anchor.clicked,true);assert.equal(requests[0].o.headers.authorization,'Bearer test-session');
 success=false;anchor.clicked=false;await m.exports.openDocument(path);assert.equal(anchor.clicked,false);assert.equal(errors.at(-1),'No autorizado');
});
function load(){const source=readFileSync(new URL('../src/lib/customer-payment-receipt.ts',import.meta.url),'utf8');const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;let m={exports:{}};Function('require','module','exports',compiled)(s=>{if(!mocks[s])throw Error(s);return mocks[s];},m,m.exports);return m.exports;}
test('recibo del pago usa monto real, cuentas, imputaciones multiples y letra X',async()=>{
 const {buildCustomerPaymentReceiptPdf}=load();calls=[];drawn=[];
 const out=await buildCustomerPaymentReceiptPdf(7,'pay');
 assert.match(out.filename,/recibo_pago/);
 assert.ok(calls.every(c=>c.company===7 && c.params.includes(7)));
 const h=drawn.find(x=>x.key==='drawHeader').args[0];assert.equal(h.code,'X');
 assert.match(JSON.stringify(drawn),/DOCUMENTO NO VALIDO COMO FACTURA/);
 for(const text of ['Banco origen','Banco destino','Factura 0002-00000130','A cuenta','1000'])assert.ok(JSON.stringify(drawn).includes(text));
});
test('pago pendiente no emite recibo de dinero recibido',async()=>{const {buildCustomerPaymentReceiptPdf}=load();payment={...payment,status:'pendiente_aprobacion'};await assert.rejects(()=>buildCustomerPaymentReceiptPdf(7,'pay'),e=>e.status===409);payment={...payment,status:'registrado'};});
test('pago anulado conserva su identificacion y se muestra ANULADO',async()=>{const {buildCustomerPaymentReceiptPdf}=load();payment={...payment,status:'anulado'};drawn=[];await buildCustomerPaymentReceiptPdf(7,'pay');assert.match(JSON.stringify(drawn),/ANULADO/);payment={...payment,status:'registrado'};});

test('portal: comprueba empresa, sucursales autorizadas y aprobacion antes de generar el PDF',async()=>{
 const source=readFileSync(new URL('../src/app/api/portal/documents/payments/[id]/route.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 let allowed=false,built=0;const queried=[];
 const aliases={
  'next/server':{NextResponse:{}},
  '@/lib/api-response':{...mocks['@/lib/api-response'],handleApiError:e=>Response.json({error:e.message},{status:e.status||500})},
  '@/lib/portal-auth':{requirePortalIdentity:async()=>({companyId:7,clientIds:['own-branch']})},
  '@/lib/request-body':{uuidParam:x=>x},
  '@/lib/db':{queryWithCompanyContext:async(company,sql,params)=>{queried.push({company,sql,params});return {rows:allowed?[{receipt_url:''}]:[]};}},
  '@/lib/customer-payment-receipt':{buildCustomerPaymentReceiptPdf:async()=>{built++;return {buffer:Buffer.from('pdf')};}},
  '@/lib/pdf/renderer':{pdfResponse:()=>new Response('pdf')},
  '@/lib/storage':{}
 };
 const m={exports:{}};Function('require','module','exports',compiled)(s=>aliases[s],m,m.exports);
 const req=new Request('https://example.com/api/portal/documents/payments/pay');
 assert.equal((await m.exports.GET(req,{params:Promise.resolve({id:'foreign'})})).status,404);assert.equal(built,0);
 allowed=true;assert.equal((await m.exports.GET(req,{params:Promise.resolve({id:'own'})})).status,200);assert.equal(built,1);
 assert.ok(queried.every(x=>x.company===7 && x.params[0]===7 && x.params[2][0]==='own-branch'));
 assert.match(queried[0].sql,/client_id=ANY\(\$3::uuid\[\]\)/);assert.match(queried[0].sql,/status='registrado'/);
});
