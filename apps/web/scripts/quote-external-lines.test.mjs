import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const require=createRequire(import.meta.url);
function load(file,aliases={}){
 const m={exports:{}};const js=ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 Function('require','module','exports',js)(key=>Object.hasOwn(aliases,key)?aliases[key]:require(key),m,m.exports);return m.exports;
}
const pricing=load('lib/order-pricing.ts');
const receipts=load('lib/receipt-types.ts');
const aliases={
 '@/lib/format':load('lib/format.ts'),
 '@/lib/order-pricing':pricing,
 '@/lib/presentation-pricing':load('lib/presentation-pricing.ts',{'@/lib/order-pricing':pricing}),
 '@/lib/receipt-types':receipts,
 '@/lib/vat-calculation':load('lib/vat-calculation.ts'),
 '@/components/customer-service-notes':{CustomerServiceNotes:()=>null},
 '@/components/ui':new Proxy({},{get:(_target,key)=>({children,...props})=>React.createElement(key==='Input'?'input':'div',key==='Input'?props:{},children)})
};
const {QuoteEntryFields}=load('app/quotes/quote-entry-fields.tsx',aliases);
const products=Array.from({length:29},(_,i)=>({id:null,name:'ARTICULO EXTERNO '+(i+1),quantity:1,discount:0,unitPrice:100+i}));
async function initialValuesFromPage(quoteProducts){
 const session={companyId:1,userId:'seller'};
 const Page=load('app/quotes/[id]/edit/page.tsx',{
  '@/lib/api-response':{ApiError:class ApiError extends Error{}},
  '@/lib/customer-access':{assertQuoteAccess:async()=>{},filterCustomerAccess:async(_s,c)=>c},
  'next/navigation':{notFound:()=>{throw Error('404')},redirect:()=>{throw Error('redirect')}},
  '@/components/module-page':{ModulePage:'section'},'@/components/ui':{Card:'article',PageHeader:'h1'},
  '@/lib/auth':{requireStaffSession:async()=>session},
  '@/lib/orders':{getQuoteFormData:async()=>({clients:[],priceLists:[{name:'L0 - EXCLUSIVO'}],products:[]})},
  '@/lib/imports':{listVendors:async()=>[]},
  '@/lib/quotes':{getQuote:async()=>({id:'quote',clientId:'',customer:{name:'Prospecto de prueba'},status:'pendiente',quoteNumber:'P-TEST',desiredDocument:'factura_a',priceListName:'L0 - EXCLUSIVO',sellerId:'seller',products:quoteProducts})},
  '@/lib/page-auth':{requirePagePermission:async()=>{}},
  '@/app/quotes/actions':{updateQuoteAction:()=>{}},
  '@/app/quotes/quote-entry-fields':{QuoteEntryFields},
  '@/app/quotes/quote-entry-form':{QuoteEntryForm:'form'},
 }).default;
 const tree=await Page({params:Promise.resolve({id:'quote'})});
 function find(element){if(!element||typeof element!=='object')return null;if(element.type===QuoteEntryFields)return element.props;const children=React.Children.toArray(element.props?.children);for(const child of children){const found=find(child);if(found)return found;}return null;}
 return find(tree);
}
function payload(html){const value=html.match(/name="productsJson"[^>]*value="([^"]*)"/);assert.ok(value,'payload hidden ausente');return JSON.parse(value[1].replaceAll('&quot;','"').replaceAll('&amp;','&').replaceAll('&#x27;',"'"));}
test('abrir un presupuesto de 29 articulos externos conserva todos los nombres y precios del servidor',async()=>{
 const props=await initialValuesFromPage(products);assert.equal(props.initialValues.lines.length,29);assert.equal(props.initialValues.lines[0].description,products[0].name);
 const html=renderToStaticMarkup(React.createElement(QuoteEntryFields,props));const body=payload(html);assert.equal(body.length,29);
 assert.equal(body.reduce((sum,r)=>sum+r.quantity*r.unitPrice,0),3306);
 assert.ok(body.every((r,i)=>!r.productId&&r.name===products[i].name&&r.unitPrice===products[i].unitPrice));
 assert.ok(html.includes('4.000,26'));assert.ok(!html.includes('Sin productos'));
});
test('una linea externa mantiene precio aunque cambie la lista; una linea de catalogo conserva su identificador',()=>{
 const catalog={id:'catalog-id',code:'DES-TEST',name:'Producto de catalogo',active:true,available:8,presentationUnits:0,cost:50,prices:{'L0 - EXCLUSIVO':9999}};
 const props={clients:[],priceLists:[{name:'L0 - EXCLUSIVO'}],products:[catalog],vendors:[],mode:'edit',quoteId:'quote',initialValues:{customerId:'',customerName:'Prospecto',desiredDocument:'factura_a',validityDays:'15',priceListOverride:'L0 - EXCLUSIVO',lines:[{productId:'',description:'Externo & especial',quantity:'2',discount:'10',unitPrice:'123.45'},{productId:catalog.id,description:catalog.name,quantity:'1',discount:'0',unitPrice:'200'}]}};
 const html=renderToStaticMarkup(React.createElement(QuoteEntryFields,props));const body=payload(html);assert.equal(body.length,2);assert.equal(body[0].name,'Externo & especial');assert.equal(body[0].unitPrice,123.45);assert.equal(body[0].discount,10);assert.equal(body[1].productId,catalog.id);assert.equal(body[1].unitPrice,200);
 assert.match(html,/sin control de stock/i);
});
