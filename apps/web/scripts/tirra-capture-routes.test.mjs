import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as domain from '../src/lib/tirra-capture-domain.ts';
import * as shortcutCore from '../src/lib/tirra-shortcuts-core.ts';
const require=createRequire(import.meta.url);
function load(path,aliases={}){const m={exports:{}};const js=ts.transpileModule(readFileSync(new URL('../src/'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;Function('require','module','exports',js)(s=>aliases[s]??require(s),m,m.exports);return m.exports;}
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const session={userId:'a486fbfe-243c-4954-8ae9-6dcd9df89278',companyId:1,role:'administrador'};
function routes({identity=session,authenticated=true}={}){
 const calls={ai:0,lookups:0,writes:0,permissions:[],access:[]};
 const aliases={
  'ai':{Output:{object:x=>x},generateText:async()=>{calls.ai++;return {output:{customerHint:'Cliente',note:'No sustituir sin consultar.',warnings:[]}};}},
  '@/lib/api-response':{ApiError,ok:x=>Response.json({ok:true,...x}),handleApiError:e=>Response.json({error:e.message},{status:e.status??500})},
  '@/lib/route-auth':{requireApiSession:async p=>{calls.permissions.push(p);if(!authenticated)throw new ApiError(401,'No autenticado');return identity;}},
  '@/lib/tirra-capture-access':{assertCapturePilot:s=>{if(!domain.isCapturePilot(s))throw new ApiError(403,'Piloto restringido');},searchCaptureCustomers:async()=>{calls.lookups++;return [{id:'one',name:'Cliente 1'},{id:'two',name:'Cliente 2'}];}},
  '@/lib/tirra-capture-domain':domain,
  '@/lib/tirra-shortcuts-core':shortcutCore,
  '@/lib/supervisor-lab/availability':{assertSupervisorAiConfigured:()=>{}},
  '@/lib/supervisor-lab/agent':{getSupervisorModelSettings:()=>({model:'mock'})},
  '@/lib/customer-access':{assertCustomerAccess:async(s,id)=>{calls.access.push([s.userId,id]);}},
  '@/lib/db':{withCompanyContext:async(_id,fn)=>{calls.writes++;return fn({});},clearReadQueryCache:()=>{}},
  '@/lib/tirra-capture-core':{appendCapturedNote:async()=>({customerId:'one',customerName:'Cliente 1'})},
  '@/lib/timezone':{localDateIso:()=> '2026-12-04'},
 };
 aliases['@/lib/tirra-capture-preview']=load('lib/tirra-capture-preview.ts',aliases);
 return {calls,preview:load('app/api/tirra/capture/preview/route.ts',aliases),confirm:load('app/api/tirra/capture/confirm/route.ts',aliases)};
}
const jsonRequest=data=>new Request('https://erp.test/api/tirra/capture/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
test('usuario sin sesión u otro empleado no llega a IA, búsqueda ni escrituras',async()=>{
 for(const config of [{authenticated:false},{identity:{...session,userId:'ab8080cd-1111-4111-8111-111111111111'}}]){
  const r=routes(config);const form=new FormData();form.append('text','Cliente: sin sustituciones.');
  const response=await r.preview.POST(new Request('https://erp.test/api/tirra/capture/preview',{method:'POST',body:form}));assert.ok([401,403].includes(response.status));
  assert.ok([401,403].includes((await r.confirm.POST(jsonRequest({}))).status));assert.equal(r.calls.ai+r.calls.lookups+r.calls.writes,0);
 }
});
test('leer una nota solo devuelve borrador y coincidencias: no guarda ni decide entre clientes',async()=>{
 const r=routes();const form=new FormData();form.append('text','Cliente: sin sustituciones.');
 const response=await r.preview.POST(new Request('https://erp.test/api/tirra/capture/preview',{method:'POST',body:form}));const data=await response.json();
 assert.equal(response.status,200);assert.equal(data.customers.length,2);assert.equal(data.preview.note,'No sustituir sin consultar.');assert.equal(r.calls.writes,0);assert.equal(response.headers.get('Cache-Control'),'private, no-store');
});
test('silencio, foto falsa y falta de confirmación no llaman a IA ni guardan',async()=>{
 const r=routes();for(const value of ['','...']){const form=new FormData();form.append('text',value);assert.equal((await r.preview.POST(new Request('https://erp.test',{method:'POST',body:form}))).status,400);}
 const form=new FormData();form.append('photo',new File(['fake'],'nota.jpg',{type:'image/jpeg'}));assert.equal((await r.preview.POST(new Request('https://erp.test',{method:'POST',body:form}))).status,415);
 assert.equal((await r.confirm.POST(jsonRequest({captureId:'650631cb-1945-4e62-ac1e-55e80a293cc0',customerId:'379dce16-81fd-4f35-a6b5-d5ba0452f991',note:'Nota sin decisión explícita'}))).status,400);
 assert.equal(r.calls.ai+r.calls.writes,0);
});
test('guardar vuelve a exigir permiso de edición y acceso al cliente; GET no ejecuta confirmación',async()=>{
 const r=routes();assert.equal(r.confirm.GET,undefined);
 const response=await r.confirm.POST(jsonRequest({captureId:'650631cb-1945-4e62-ac1e-55e80a293cc0',customerId:'379dce16-81fd-4f35-a6b5-d5ba0452f991',note:'No sustituir productos.',decision:'confirm'}));
 assert.equal(response.status,200);assert.deepEqual(r.calls.permissions,[[{resource:'clientes',action:'editar'}]]);assert.equal(r.calls.access[0][1],'379dce16-81fd-4f35-a6b5-d5ba0452f991');assert.equal(r.calls.writes,1);
});
test('las preferencias se muestran como texto, sin interpretar HTML de notas',()=>{
 const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');const {CustomerServiceNotes}=load('components/customer-service-notes.tsx');
 const html=renderToStaticMarkup(React.createElement(CustomerServiceNotes,{notes:'No bolsas cristal. <script>bad()</script>'}));
 assert.match(html,/No bolsas cristal/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
 assert.equal(renderToStaticMarkup(React.createElement(CustomerServiceNotes,{})),'');
});
