import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(path, aliases={}) {
 const js=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const m={exports:{}};Function('require','module','exports',js)(s=>aliases[s]??require(s),m,m.exports);return m.exports;
}
const { productAssortmentSql }=load('../src/lib/price-list-assortment.ts');
test('null selection leaves complete lists unchanged; empty selection shows no products',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
 try {
 await db.exec("CREATE TABLE products(id uuid,empresa_id int,active boolean); INSERT INTO products VALUES ('00000000-0000-4000-8000-000000000001',1,true),('00000000-0000-4000-8000-000000000002',1,true),('00000000-0000-4000-8000-000000000003',2,true);");
 for(const [ids,expected] of [[null,2],[[],0],[['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003'],1]]){
  const params=[1];const condition=productAssortmentSql(ids,params);
  const r=await db.query(`SELECT count(*)::int n FROM products p WHERE p.empresa_id=$1 AND p.active AND ${condition}`,params);
  assert.equal(r.rows[0].n,expected);
 }
 } finally {await db.close();}
});
test('price page, count, categories and PDF share the persisted selection; storefront stays separate',()=>{
 const catalog=readFileSync(new URL('../src/lib/catalog.ts',import.meta.url),'utf8');
 const prices=catalog.slice(catalog.indexOf('export async function listSalePrices'),catalog.indexOf('export async function listStorefrontProducts'));
 assert.match(prices,/productAssortmentSql\(input.assortmentProductIds/);
 assert.match(prices,/COUNT\(\*\)[\s\S]*WHERE \$\{where\}/);
 assert.match(prices,/LIMIT[\s\S]*OFFSET/);
 const page=readFileSync(new URL('../src/app/prices/page.tsx',import.meta.url),'utf8');
 assert.match(page,/assortmentProductIds: activeList\?\.assortmentProductIds/);
 assert.match(page,/listProductCategories\(session.companyId, activeList\?\.assortmentProductIds/);
 const pdf=readFileSync(new URL('../src/lib/pdf/documents.ts',import.meta.url),'utf8').split('export async function buildPriceListPdf')[1].split('export async function buildOrderRequestPdf')[0];
 assert.match(pdf,/selectedList.assortment_product_ids/);
 assert.match(pdf,/AND \$\{assortment\}/);
 const storefront=catalog.split('export async function listStorefrontProducts')[1].split('export async function')[0];
 assert.doesNotMatch(storefront,/assortment|selectedProduct/);
});

test('migration selects household goods including ammoniacal 5L only for StarLim Minorista',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
 try {
 await db.exec(`CREATE TABLE listas_precio(id int,empresa_id int,nombre text);
 CREATE TABLE products(id uuid,empresa_id int,sku text,name text,active boolean);
 INSERT INTO listas_precio VALUES (5,1,'MINORISTA'),(3,1,'L1 - VOLUMEN'),(15,2,'MINORISTA');
 INSERT INTO products VALUES
 ('00000000-0000-4000-8000-000000000001',1,'LIM-00405','DESENGRASANTE AMONIACAL X5 LTS',true),
 ('00000000-0000-4000-8000-000000000002',1,'LIM-00304','DESENGRASANTE IND. SB7 X 5 LTS',true),
 ('00000000-0000-4000-8000-000000000003',1,NULL,'HEROE LAVANDINA CLASICA X 1 LT',true),
 ('00000000-0000-4000-8000-000000000004',2,'LIM-00405','DESENGRASANTE AMONIACAL X5 LTS',true),
 ('00000000-0000-4000-8000-000000000005',1,'ART-00122','CABO INACTIVO',false);`);
 const migration=readFileSync(new URL('../../../supabase/migrations/20261222172608_price_list_assortment.sql',import.meta.url),'utf8');
 await db.exec(migration);
 const {rows}=await db.query('SELECT id,assortment_product_ids ids FROM listas_precio ORDER BY id');
 assert.deepEqual(rows[0],{id:3,ids:null});
 assert.deepEqual(rows[1].ids,['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003']);
 assert.deepEqual(rows[2],{id:15,ids:null});
 await db.exec("UPDATE listas_precio SET assortment_product_ids=ARRAY[]::uuid[] WHERE id=5");
 await db.exec(migration);
 assert.deepEqual((await db.query('SELECT assortment_product_ids ids FROM listas_precio WHERE id=5')).rows[0].ids,[]);
 } finally {await db.close();}
});

test('actual catalog queries keep pagination, search and category options inside the selection',async()=>{
 const {PGlite}=await import('@electric-sql/pglite');const db=new PGlite();
 try {
 await db.exec(`CREATE TABLE products(id uuid,empresa_id int,active boolean,name text,sku text,category text,category_code text,supplier_id uuid,cost numeric,image_path text,presentation_units int);
 CREATE TABLE suppliers(id uuid,empresa_id int,display_name text);
 CREATE TABLE listas_precio(id int,empresa_id int,nombre text,activa int,blocked_until date);
 CREATE TABLE margenes(empresa_id int,codigo text);
 CREATE TABLE margenes_listas(empresa_id int,lista_id int,codigo text);
 INSERT INTO listas_precio VALUES(5,1,'MINORISTA',1,NULL);
 INSERT INTO products VALUES
 ('00000000-0000-4000-8000-000000000001',1,true,'AMONIACAL','LIM-00405','LIMPIEZA','LIM',NULL,100,NULL,1),
 ('00000000-0000-4000-8000-000000000002',1,true,'TRAPO','TEX-00102','TEXTIL','TEX',NULL,200,NULL,1),
 ('00000000-0000-4000-8000-000000000003',1,true,'INDUSTRIAL','LIM-00304','INDUSTRIAL','LIM',NULL,300,NULL,1);`);
 const catalog=load('../src/lib/catalog.ts',{
  '@/lib/price-list-assortment':{productAssortmentSql},
  '@/lib/stock-balance-sql':{stockMovementDeltaSql:()=> '0'},
  '@/lib/db':{queryWithCompanyContext:(_company,sql,params)=>db.query(sql,params)},
  '@/lib/pagination':{parsePagination:input=>({page:Number(input.page)||1,pageSize:1,offset:((Number(input.page)||1)-1)})},
  '@/lib/product-pricing-sql':{productMarginCodeExpression:()=> 'p.category_code',dynamicPriceSqlExpression:()=> 'p.cost'},
  '@/lib/storage':{},'@/lib/product-profit':{},
 });
 const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
 const first=await catalog.listSalePrices({companyId:1,assortmentProductIds:ids});
 const second=await catalog.listSalePrices({companyId:1,assortmentProductIds:ids,page:'2'});
 assert.equal(first.meta.total,2);assert.equal(first.meta.totalPages,2);
 assert.deepEqual([first.data[0].name,second.data[0].name],['AMONIACAL','TRAPO']);
 assert.equal((await catalog.listSalePrices({companyId:1,assortmentProductIds:ids,query:'INDUSTRIAL'})).meta.total,0);
 assert.deepEqual(await catalog.listProductCategories(1,ids),['LIMPIEZA','TEXTIL']);
 assert.equal((await catalog.listSalePrices({companyId:1})).meta.total,3);
 } finally {await db.close();}
});

