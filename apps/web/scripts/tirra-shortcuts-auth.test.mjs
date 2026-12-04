import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function load(path,aliases){const m={exports:{}};const js=ts.transpileModule(readFileSync(new URL('../src/'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;Function('require','module','exports',js)(s=>Object.hasOwn(aliases,s)?aliases[s]:require(s),m,m.exports);return m.exports;}
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const principal={companyId:1,userId:'a486fbfe-243c-4954-8ae9-6dcd9df89278',deviceId:'650631cb-1945-4e62-ac1e-55e80a293cc0'};
const session={...principal,role:'administrador'};
function auth({identity=session,denyPermission=false,pilot=true}={}){
 const effects={claim:0,identity:0};
 const client={query:async()=>({rows:[]}),release:()=>{}};
 const a=load('lib/tirra-shortcuts-auth.ts',{
  'server-only':{},'@/lib/db':{getDbPool:()=>({connect:async()=>client})},'@/lib/api-response':{ApiError},
  '@/lib/auth':{validateSessionIdentity:async()=>{effects.identity++;return identity;}},
  '@/lib/route-auth':{requireApiSession:async()=>session,requireSessionPermission:async()=>{if(denyPermission)throw new ApiError(403,'Sin permiso');}},
  '@/lib/tirra-capture-access':{assertCapturePilot:()=>{if(!pilot)throw new ApiError(403,'No piloto');}},
  '@/lib/tirra-shortcuts-core':{claimDeviceRequest:async()=>{effects.claim++;return principal;}},
  '@/lib/env':{envValue:()=> 'test-only-secret-of-sufficient-length'},
 });return {a,effects};
}
const token='tirra_'+'a'.repeat(43);
test('solo Bearer de Atajos sin cookies ni Origin llega a la vinculación; la identidad se revalida cada vez',async()=>{
 const f=auth();for(const headers of [{},{authorization:'Bearer bad'},{authorization:'Bearer '+token,cookie:'session=x'},{authorization:'Bearer '+token,origin:'https://starlim.vercel.app'}])await assert.rejects(f.a.requireShortcutDevice(new Request('https://erp.test',{headers})));
 assert.equal(f.effects.claim,0);for(let i=0;i<2;i++)assert.equal((await f.a.requireShortcutDevice(new Request('https://erp.test',{headers:{authorization:'Bearer '+token}}))).session.role,'administrador');assert.equal(f.effects.identity,2);
});
test('baja de identidad, permisos o piloto bloquea una clave existente; emisión también revalida identidad',async()=>{
 for(const opts of [{identity:null},{denyPermission:true},{pilot:false}]){const f=auth(opts);await assert.rejects(f.a.requireShortcutDevice(new Request('https://erp.test',{headers:{authorization:'Bearer '+token}})));await assert.rejects(f.a.requireShortcutOwner());}
});
test('la excepción de origen solo cubre las dos rutas de dispositivo; no relaja gestión ni rutas web',()=>{
 const {NextRequest,NextResponse}=require('next/server');
 const p=load('proxy.ts',{'next/server':{NextResponse},'@/lib/session-token':{SESSION_COOKIE:'starlim_node_session',decodeSession:()=>null,encodeSession:()=>'',refreshSession:s=>s,sessionCookieOptions:()=>({})}});
 const request=(path,headers={})=>new NextRequest('https://starlim.vercel.app'+path,{method:'POST',headers});
 for(const path of ['/api/tirra/shortcuts/prepare','/api/tirra/shortcuts/confirm']){assert.equal(p.proxy(request(path)).status,200);assert.equal(p.proxy(request(path,{origin:'https://evil.test'})).status,403);assert.equal(p.proxy(request(path,{cookie:'starlim_node_session=x'})).status,403);}
 for(const path of ['/api/tirra/shortcuts/devices','/api/tirra/capture/confirm','/api/orders'])assert.equal(p.proxy(request(path)).status,403);
});
test('lectura con límite rechaza cuerpos grandes sin Content-Length y JSON inválido',async()=>{
 const mod=load('lib/tirra-capture-preview.ts',{'ai':{},'@/lib/tirra-shortcuts-core':{},'@/lib/api-response':{ApiError},'@/lib/tirra-capture-domain':{},'@/lib/supervisor-lab/availability':{},'@/lib/supervisor-lab/agent':{}});
 await assert.rejects(mod.readLimitedJson(new Request('https://erp.test',{method:'POST',body:'x'.repeat(100)}),50),e=>e.status===413);
 await assert.rejects(mod.readLimitedJson(new Request('https://erp.test',{method:'POST',body:'not json'})),e=>e.status===400);
 assert.deepEqual(await mod.readLimitedJson(new Request('https://erp.test',{method:'POST',body:'{"text":"Hola"}'})),{text:'Hola'});
});
