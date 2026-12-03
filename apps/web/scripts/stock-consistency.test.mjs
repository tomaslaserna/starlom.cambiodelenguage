import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';
function load(name,deps={}) {
 const source=readFileSync(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8');
 const m={exports:{}};
 Function('require','module','exports',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(id=>deps[id]??(id==='@/lib/stock-balance-sql'&&existsSync(new URL('../src/lib/stock-balance-sql.ts',import.meta.url))?load('stock-balance-sql',{'@/lib/order-status':load('order-status')}):{}),m,m.exports);
 return m.exports;
}
test('compras muestra físico, reservas y disponible del mismo producto sin mezclar tránsito',async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec(`
 CREATE TABLE products(id uuid,empresa_id int,sku text,name text,supplier_id uuid,cost numeric,image_path text,active bool);
 ALTER TABLE products ADD COLUMN category_code text, ADD COLUMN category text;
 CREATE TABLE suppliers(id uuid,empresa_id int,display_name text);
 CREATE TABLE stock_movements(product_id uuid,empresa_id int,movement_type text,quantity numeric,purchase_id uuid);
 CREATE TABLE sales(id uuid,empresa_id int,order_status text,status text,stock_discounted bool);
 CREATE TABLE sale_items(product_id uuid,empresa_id int,sale_id uuid,quantity numeric);
 CREATE TABLE purchases(id uuid,empresa_id int,status text,purchase_type text);
 CREATE TABLE purchase_items(purchase_id uuid,product_id uuid,empresa_id int,quantity numeric);
 INSERT INTO products(id,empresa_id,sku,name,supplier_id,cost,image_path,active) VALUES('00000000-0000-0000-0000-000000000001',1,'MANGA','Mangas',NULL,100,NULL,true);
 INSERT INTO stock_movements VALUES('00000000-0000-0000-0000-000000000001',1,'entrada_compra',10,NULL),('00000000-0000-0000-0000-000000000001',1,'salida_venta',2,NULL),('00000000-0000-0000-0000-000000000001',2,'entrada_compra',100,NULL);
 INSERT INTO sales VALUES('00000000-0000-0000-0000-000000000002',1,'confirmado',NULL,false);
 INSERT INTO sale_items VALUES('00000000-0000-0000-0000-000000000001',1,'00000000-0000-0000-0000-000000000002',3);
 INSERT INTO purchases VALUES('00000000-0000-0000-0000-000000000003',1,'pendiente','pedido');
 INSERT INTO purchase_items VALUES('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001',1,20);
 `);
 const lib=load('purchases',{'@/lib/db':{queryWithCompanyContext:(_,sql,args)=>db.query(sql,args)}});
 let p=(await lib.listPurchaseFormProducts(1))[0];
 assert.equal(p.stock,8);assert.equal(p.reservedStock,3);assert.equal(p.availableStock,5);assert.equal(p.pendingPurchase,20);
 const dbDependency={'@/lib/db':{queryWithCompanyContext:(_,sql,args)=>db.query(sql,args)}};
 const inventory=load('inventory',dbDependency);
 const orders=load('orders',dbDependency);
 let stockPage=(await inventory.listInventoryProducts(1))[0];
 assert.equal(stockPage.stock,8);assert.equal(stockPage.availableStock,5);
 assert.equal((await orders.listOfferProductOptions(1))[0].available,5);
 // Una recepción parcial conserva sólo el saldo que falta ingresar.
 await db.exec(`UPDATE purchases SET status='recibida'; INSERT INTO stock_movements VALUES('00000000-0000-0000-0000-000000000001',1,'entrada_compra',7,'00000000-0000-0000-0000-000000000003');`);
 p=(await lib.listPurchaseFormProducts(1))[0];assert.equal(p.stock,15);assert.equal(p.pendingPurchase,13);
 // Registrar la recepción traslada tránsito a físico, sin sumar dos veces.
 await db.exec(`INSERT INTO stock_movements VALUES('00000000-0000-0000-0000-000000000001',1,'entrada_compra',13,'00000000-0000-0000-0000-000000000003');`);
 p=(await lib.listPurchaseFormProducts(1))[0];
 assert.equal(p.stock,28);assert.equal(p.availableStock,25);assert.equal(p.pendingPurchase,0);
 await db.exec(`UPDATE sales SET order_status='cancelado';`);
 p=(await lib.listPurchaseFormProducts(1))[0];assert.equal(p.availableStock,28);
});

test('una lectura de stock vuelve a consultar el saldo después de una recepción en otra instancia',async()=>{
 let stock=2;
 const client={query:async sql=>({rows:/stock_movements/.test(sql)?[{stock}]:[],rowCount:1}),release(){}};
 const db=load('db',{
  pg:{Pool:class{async connect(){return client}}},
  '@/lib/env':{getDatabaseEnv:()=>({connectionString:'postgres://test'}),envValue:()=>undefined},
  '@/lib/timezone':{BUSINESS_TIME_ZONE:'America/Argentina/Cordoba'},
 });
 const sql='SELECT SUM(quantity) AS stock FROM stock_movements WHERE empresa_id=$1';
 assert.equal((await db.queryWithCompanyContext(1,sql,[1])).rows[0].stock,2);
 stock=22;
 assert.equal((await db.queryWithCompanyContext(1,sql,[1])).rows[0].stock,22);
});
