import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const path = new URL('../src/lib/customer-access.ts', import.meta.url);
const session = { companyId: 1, userId: 'mati', role: 'vendedor', username: 'Matias Ferrer', displayName: 'Matias Ferrer' };
let rows = [{ id: 'own' }];
let all = false;
function load(query = async()=>({rows})) {
  assert.ok(existsSync(path), 'Missing server-side customer access policy');
  const compiled = ts.transpileModule(readFileSync(path, 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const compiledModule = {exports:{}};
  Function('require','module','exports',compiled)(s => ({
    '@/lib/auth': {normalizeRole:r=>r},
    '@/lib/route-auth': {isFullAccessRole:r=>r==='administrador'||r==='jefe',sessionAllows:async()=>all,CUSTOMERS_ALL_READ_PERMISSION:{}},
    '@/lib/db': {queryWithCompanyContext:(_company, sql, params)=>query(sql, params)},
    '@/lib/api-response': {ApiError:class extends Error {constructor(status,message){super(message);this.status=status;}}},
  }[s] ?? require(s)),compiledModule,compiledModule.exports);
  return compiledModule.exports;
}
test('seller only receives assigned clients, including an empty portfolio',async()=>{
  const access=load();
  assert.deepEqual(await access.customerAccessIds(session),['own']);
  rows=[];
  assert.deepEqual(await access.filterCustomerAccess(session,[{id:'other'}]),[]);
  await assert.rejects(access.assertCustomerAccess(session,'other'),e=>e.status===403);
  rows=[{id:'own'}];
  assert.deepEqual(await access.filterCustomerAccess(session,[{id:'own'},{id:'other'}]),[{id:'own'}]);
});
test('order creation and editing expose the same complete customer list to operational sellers',async()=>{
  rows=[{id:'own'}];
  const access=load();
  assert.equal(typeof access.orderFormClients,'function','Missing shared order-form customer policy');
  const customers=[{id:'own',name:'Asignado'},{id:'other',name:'Cliente de otro vendedor'}];
  assert.deepEqual(await access.orderFormClients(session,customers),customers);
  assert.deepEqual(
    await access.orderFormClients({...session,role:'operador',userId:'fran'},customers),
    customers,
  );
});
test('Fran operator role is restricted to assigned accounts without changing his operating permissions',async()=>{
  const access=load();
  const fran={...session,userId:'fran',role:'operador',username:'Francisco Valdes',displayName:'Francisco Valdes'};
  assert.deepEqual(await access.customerAccessIds(fran),['own']);
  await assert.rejects(access.assertCustomerAccess(fran,'other'),e=>e.status===403);
  assert.equal(access.quoteIsAccessible({clientId:'',sellerId:'fran'},[],fran.userId),true);
  assert.equal(access.quoteIsAccessible({clientId:'',sellerId:'mati'},[],fran.userId),false);
});
test('quote creator keeps access even when the client belongs to another portfolio',async()=>{
  const {quoteIsAccessible}=load();
  assert.equal(quoteIsAccessible({clientId:'other',sellerId:'fran',creatorProfileId:'mati'},['own'],'mati'),true);
  assert.equal(quoteIsAccessible({clientId:'other',sellerId:'fran',creatorProfileId:'lucas',visibleToAll:true},['own'],'mati'),false);
  assert.equal(quoteIsAccessible({clientId:'own',sellerId:'lucas'},['own'],'mati'),true);
  assert.equal(quoteIsAccessible({clientId:'',sellerId:'mati'},[],'mati'),true);
  assert.equal(quoteIsAccessible({clientId:'',sellerId:'fran',creatorProfileId:'lucas',visibleToAll:true},[],'mati'),false);
});
test('administrators and principal seller retain global access',async()=>{
  const {customerAccessIds}=load();
  assert.equal(await customerAccessIds({...session,role:'administrador'}),null);
  all=true;
  assert.equal(await customerAccessIds({...session,userId:'lucas'}),null);
  all=false;
});
test('SQL excludes origin-only matches and other companies',async()=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  try {
    await db.exec(`CREATE TABLE clients(id text, empresa_id int, assigned_seller text, seller_name text);
      INSERT INTO clients VALUES ('assigned',1,' Matias Ferrer ','Lucas'),
      ('origin-only',1,'Fran','Matias Ferrer'),('other-company',2,'Matias Ferrer',''),('unassigned',1,NULL,'');`);
    const access=load((sql,params)=>db.query(sql,params));
    assert.deepEqual(await access.customerAccessIds(session),['assigned']);
  } finally {await db.close();}
});
test('direct quote access denies an unrelated public quote and permits an assigned customer',async()=>{
  const own=load(async(sql)=>({rows: sql.includes('FROM quotes') ? [{clientId:'own',sellerId:'lucas'}] : [{id:'own'}]}));
  await own.assertQuoteAccess(session,'P-1');
  const other=load(async(sql)=>({rows: sql.includes('FROM quotes') ? [{clientId:'other',sellerId:'fran'}] : [{id:'own'}]}));
  await assert.rejects(other.assertQuoteAccess(session,'P-2'),e=>e.status===403);
});
test('direct quote access permits the creator even when seller and portfolio belong to others',async()=>{
  const creator=load(async(sql)=>({rows: sql.includes('FROM quotes') ? [{clientId:'other',sellerId:'fran',creatorProfileId:'mati'}] : [{id:'own'}]}));
  await creator.assertQuoteAccess(session,'P-CREADO');
});
test('sales engine SQL returns assigned-client and self-authored quotes while excluding public foreign quotes',async()=>{
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  const own='11111111-1111-4111-8111-111111111111';
  const other='22222222-2222-4222-8222-222222222222';
  const user='33333333-3333-4333-8333-333333333333';
  const author='44444444-4444-4444-8444-444444444444';
  try {
    await db.exec(`CREATE TABLE clients(id uuid, empresa_id int, assigned_seller text, display_name text, legal_name text);
      CREATE TABLE profiles(id uuid, username text, full_name text);
      CREATE TABLE quotes(id uuid, empresa_id int, client_id uuid, seller_id uuid, created_by_profile_id uuid, quote_number text,
        client_name text,total_amount numeric,created_at timestamp,validity_days int,status text,approved_at timestamp,visible_to_all boolean);
      INSERT INTO clients VALUES ('${own}',1,'Matias Ferrer','Own',''),('${other}',1,'Fran','Other','');
      INSERT INTO profiles VALUES ('${author}','francisco','Francisco');
      INSERT INTO quotes VALUES ('${own}',1,'${own}','${author}','${author}','P-OWN','Own',100,NOW(),15,'pendiente',NULL,FALSE),
        ('${other}',1,'${other}','${author}','${author}','P-OTHER','Other',200,NOW(),15,'pendiente',NULL,TRUE),
        ('55555555-5555-4555-8555-555555555555',1,'${other}','${author}','${user}','P-AUTHORED','Other',300,NOW(),15,'pendiente',NULL,FALSE);`);
    const query=(sql,params)=>db.query(sql,params);
    const compiled=ts.transpileModule(readFileSync(new URL('../src/lib/crm.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const compiledModule={exports:{}};
    const aliases={
      '@/lib/customer-access':load(query),
      '@/lib/db':{queryWithCompanyContext:(_c,sql,params)=>query(sql,params)},
      '@/lib/crm-quotes':{classifyQuote:()=> 'vigentes',topQuoteClients:()=>[]},
    };
    Function('require','module','exports',compiled)(s=>aliases[s]??{},compiledModule,compiledModule.exports);
    const result=await compiledModule.exports.getVendorQuotes({...session,userId:user});
    assert.deepEqual(result.buckets.vigentes.map(q=>q.quoteNumber).sort(),['P-AUTHORED','P-OWN']);
    all=true;
    const principal=await compiledModule.exports.getVendorQuotes({...session,userId:user,username:'lucaslaserna',displayName:'Lucas La Serna'});
    assert.deepEqual(principal.buckets.vigentes.map(q=>q.quoteNumber).sort(),['P-AUTHORED','P-OTHER','P-OWN']);
  } finally {all=false;await db.close();}
});

test('new clients created by a scoped seller are assigned to their own portfolio', async () => {
  const { assignNewCustomer } = load();
  const input = { name: 'Cliente nuevo', assignedSeller: 'Otro vendedor' };
  assert.deepEqual(await assignNewCustomer(session, input), { ...input, assignedSeller: session.displayName });
  assert.deepEqual(await assignNewCustomer({ ...session, role: 'administrador' }, input), input);
});
