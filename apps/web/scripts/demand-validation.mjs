import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
const cache=new Map();
function load(name,old=false){const key=name+old;if(cache.has(key))return cache.get(key);const m={exports:{}};
 const source=old?execFileSync('git',['show',`HEAD:apps/web/src/lib/${name}.ts`],{encoding:'utf8'}):fs.readFileSync(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8');
 Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(id=>id==='@/lib/db'?{queryWithCompanyContext:async(_,sql)=>{sqlCapture=sql;return {rows:[]}}}:id==='@/lib/timezone'?{localDateIso:()=> '2026-12-03'}:id.startsWith('@/lib/')?load(id.slice(6)):{},m,m.exports);cache.set(key,m.exports);return m.exports;
}
let sqlCapture='';
if(process.argv[2]==='sql'){
 const sql=load('replenishment-query').replenishmentInputSql;
 await load('replenishment-v2',true).getReplenishmentSuggestions(1);
 console.log(JSON.stringify({input:sql,old:sqlCapture}));
}else{
 const sets=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const {mapReplenishmentItem}=load('replenishment-v2');
 const {planDemand}=load('demand-planning');
 const output=sets.map(set=>{
  const items=set.rows.map(r=>mapReplenishmentItem(r,set.asOf));
  let forecastSum=0,actualSum=0,error=0,oldError=0,under=0,over=0,n=0,smape=0,oldSmape=0,falsePositive=0,oldFalsePositive=0,missed=0,oldMissed=0;
  for(const r of set.rows){
   if(!r.futureEvents)continue;
   const input={asOf:set.asOf,events:r.events,physical:0,reserved:0,incoming:0,minimum:0,pack:1,leadDays:5};
   const pred=planDemand(input),actual=r.futureEvents.reduce((s,e)=>s+Number(e.quantity),0);
   if(!r.events.length&&actual===0)continue;
   const old=(pred.sold30*.6+pred.soldPrevious30*.3+Math.max(0,pred.sold90-pred.sold30-pred.soldPrevious30)*.1);
   forecastSum+=pred.monthlyForecast;actualSum+=actual;error+=Math.abs(pred.monthlyForecast-actual);oldError+=Math.abs(old-actual);under+=Math.max(0,actual-pred.monthlyForecast);over+=Math.max(0,pred.monthlyForecast-actual);n++;
   smape+=pred.monthlyForecast+actual>0?2*Math.abs(pred.monthlyForecast-actual)/(pred.monthlyForecast+actual):0;
   oldSmape+=old+actual>0?2*Math.abs(old-actual)/(old+actual):0;
   if(actual===0&&pred.monthlyForecast>0)falsePositive++;
   if(actual===0&&old>0)oldFalsePositive++;
   if(actual>0&&pred.monthlyForecast===0)missed++;
   if(actual>0&&old===0)oldMissed++;
  }
  return {asOf:set.asOf,products:items.length,buyProducts:items.filter(i=>i.suggestedQuantity>0).length,buyNet:items.reduce((s,i)=>s+i.suggestedCost,0),recurring:items.filter(i=>i.demandClass==='habitual'||i.demandClass==='ciclo_largo').length,isolated:items.filter(i=>i.demandClass==='ocasional').length,isolatedAutomaticWithoutCommitment:set.rows.filter((r,i)=>items[i].demandClass==='ocasional'&&Number(r.reserved_stock)===0&&Number(r.minimum_stock)===0&&items[i].suggestedQuantity>0).length,
   examples:items.filter(i=>['DES-00342','LIM-00304','LIM-00001','DES-01026','DES-00662'].includes(i.sku)),
   backtest:n?{products:n,smape:smape/n,oldSmape:oldSmape/n,falsePositive,oldFalsePositive,missed,oldMissed,forecastSum,actualSum,absoluteError:error,oldAbsoluteError:oldError,under,over,note:'SMAPE promedia errores relativos por SKU. Cantidades heterogéneas no son volumen físico. No simula inventario histórico ni prueba ausencia de faltantes.'}:null};
 });console.log(JSON.stringify(output,null,2));
}
