import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {renderToStaticMarkup} from 'react-dom/server';
import React from 'react';
import ts from 'typescript';
const require=createRequire(import.meta.url),root=path.resolve('src'),cache=new Map();
const dataset=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))[0];
const overrides={
 '@/lib/db':{queryWithCompanyContext:async()=>({rows:dataset.rows})},
 '@/lib/auth':{requireStaffSession:async()=>({companyId:1})},
 '@/lib/page-auth':{requirePagePermission:async()=>{}},
 '@/lib/route-auth':{},
 '@/components/module-page':{ModulePage:({children})=>React.createElement('main',{style:{padding:24}},children)},
};
function load(filename){filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename).exports;const m={exports:{}};cache.set(filename,m);
 const src=fs.readFileSync(filename,'utf8');const js=ts.transpileModule(src,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 Function('require','module','exports',js)(id=>{
  if(overrides[id])return overrides[id];
  if(id.startsWith('@/')||id.startsWith('.')){const p=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(filename),id);const f=[p+'.ts',p+'.tsx',path.join(p,'index.ts')].find(f=>fs.existsSync(f));if(f)return load(f);}
  return require(id);
 },m,m.exports);return m.exports;
}
const Page=load(path.join(root,'app/purchases/replenishment/page.tsx')).default;
const styles=fs.readdirSync('.next/static/chunks').filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync('.next/static/chunks/'+f,'utf8')).join('\n');
for(const view of ['reponer','revisar','sin_recompra']){
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({view,q:view==='reponer'?'AFASON':view==='revisar'?'BANDAS ELASTICAS':''})}));
 fs.writeFileSync(`../../../../work/demand-${view}.html`,`<!doctype html><meta charset="utf-8"><style>${styles}</style>${html}`);
 console.log(JSON.stringify({view,bytes:html.length,hasTable:html.includes('<table'),hasReview:html.includes('Revisar demanda')}));
}
