import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as core from '../src/lib/tirra-shortcuts-core.ts';
import * as domain from '../src/lib/tirra-capture-domain.ts';
import * as prospectDraft from '../src/lib/tirra-prospect-draft.ts';
const require=createRequire(import.meta.url);
function load(path,aliases){const m={exports:{}};const js=ts.transpileModule(readFileSync(new URL('../src/'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;Function('require','module','exports',js)(s=>aliases[s]??require(s),m,m.exports);return m.exports;}
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const principal={deviceId:'650631cb-1945-4e62-ac1e-55e80a293cc0',userId:'a486fbfe-243c-4954-8ae9-6dcd9df89278',companyId:1};
const customer='379dce16-81fd-4f35-a6b5-d5ba0452f991',other='379dce16-81fd-4f35-a6b5-d5ba0452f992',key='test-only-draft-signing-key-not-production';
function fixture({denied=false,accessDenied=false,customers}={}){
 const effects={writes:0,ai:0,locks:0};
 const aliases={
  '@/lib/tirra-capture-domain':domain,
  '@/lib/tirra-prospect-draft':prospectDraft,
  '@/lib/tirra-shortcut-prospects':{},
  '@/lib/supervisor-lab/action-proposals':{},
  '@/lib/supervisor-lab/action-execution':{},
  '@/lib/api-response':{ApiError,ok:x=>Response.json({ok:true,...x}),handleApiError:e=>Response.json({ok:false,error:e.message},{status:e.status??500})},
  '@/lib/tirra-shortcuts-auth':{requireShortcutDevice:async()=>{if(denied)throw new ApiError(401,'Revocado');return {principal,session:principal};},shortcutSecret:()=>key},
  '@/lib/tirra-capture-preview':{readLimitedJson:r=>r.json(),readCapturePreview:async()=>{effects.ai++;return {customerHint:'Cascada',note:'No sustituir.',warnings:['Presentación ilegible'],sourceHash:'a'.repeat(64)};}},
  '@/lib/tirra-capture-access':{searchCaptureCustomers:async()=>customers??[{id:customer,name:'LA CASCADA',legalName:'UNO'},{id:other,name:'LA CASCADA',legalName:'DOS'}]},
  '@/lib/tirra-shortcuts-core':{...core,lockActiveDevice:async()=>{effects.locks++;if(denied)throw new ApiError(401,'Revocado');}},
  '@/lib/customer-access':{assertCustomerAccess:async()=>{if(accessDenied)throw new ApiError(403,'Sin acceso');}},
  '@/lib/db':{withCompanyContext:async(_id,fn)=>fn({}),clearReadQueryCache:()=>{}},
  '@/lib/tirra-capture-core':{appendCapturedNote:async(_tx,_s,p)=>{effects.writes++;return {customerId:p.customerId,customerName:'LA CASCADA'};}},
  '@/lib/timezone':{localDateIso:()=> '2026-12-04'},
 };
 return {effects,prepare:load('app/api/tirra/shortcuts/prepare/route.ts',aliases),confirm:load('app/api/tirra/shortcuts/confirm/route.ts',aliases)};
}
const request=body=>new Request('https://erp.test/api/tirra/shortcuts/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
test('dispositivo inválido se bloquea antes de IA y escritura',async()=>{const f=fixture({denied:true});assert.equal((await f.prepare.POST(request({text:'Hola'}))).status,401);assert.equal((await f.confirm.POST(request({}))).status,401);assert.equal(f.effects.ai+f.effects.writes,0);});
test('preparar devuelve opciones separadas para homónimos y avisos dentro del resumen sin guardar',async()=>{const f=fixture();const r=await f.prepare.POST(request({text:'Cascada: sin cambios.'}));assert.equal(r.status,200);const d=await r.json();assert.equal(Object.keys(d.choices).length,2);assert.equal(f.effects.writes,0);for(const choice of Object.values(d.choices)){assert.match(choice.summary,/Presentación ilegible/);assert.match(choice.summary,/LA CASCADA/);assert.equal(core.verifyShortcutDraft(choice.draft,principal,key).note,'No sustituir.');}});
test('solo decisión explícita con borrador intacto y acceso actual permite guardar',async()=>{
 const f=fixture();const draft=core.signShortcutDraft(principal,{customerId:customer,note:'No sustituir.',warnings:[],sourceHash:'a'.repeat(64)},key);
 for(const body of [{draft},{draft,decision:'cancel'},{draft:draft+'x',decision:'confirm'},{draft,decision:'confirm',note:'Alterada'}])assert.equal((await f.confirm.POST(request(body))).status,400);
 assert.equal(f.effects.writes,0);const denied=fixture({accessDenied:true});assert.equal((await denied.confirm.POST(request({draft,decision:'confirm'}))).status,403);assert.equal(denied.effects.writes,0);
 const response=await f.confirm.POST(request({draft,decision:'confirm'}));assert.equal(response.status,200);assert.equal(f.effects.writes,1);assert.equal(f.effects.locks,1);assert.match((await response.json()).message,/guardada/i);
});

test('homónimos indistinguibles bloquean; direcciones distintas se repiten en selección y resumen sin claves dinámicas',async()=>{
 const ambiguous=[{id:customer,name:'Cliente S.A.',legalName:'Igual'},{id:other,name:'Cliente S.A.',legalName:'Igual'}];
 assert.equal((await fixture({customers:ambiguous}).prepare.POST(request({text:'Cliente'}))).status,422);
 const f=fixture({customers:ambiguous.map((c,i)=>({...c,address:i?'San Martín 200':'San Martín 100'}))});const d=await (await f.prepare.POST(request({text:'Cliente'}))).json();assert.equal(Object.keys(d.choices).length,2);
 for(const [label,value] of Object.entries(d.choices)){assert.match(label,/San Martín (100|200)/);assert.match(value.summary,new RegExp(label.includes('100')?'San Martín 100':'San Martín 200'));assert.equal(typeof value.draft,'string');}
});
