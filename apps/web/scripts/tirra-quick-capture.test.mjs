import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { parseCaptureConfirmation, captureFragmentText, isCapturePilot, validateCapturePhoto } from '../src/lib/tirra-capture-domain.ts';
import { appendCapturedNote } from '../src/lib/tirra-capture-core.ts';

const user='a486fbfe-243c-4954-8ae9-6dcd9df89278', customer='379dce16-81fd-4f35-a6b5-d5ba0452f991';
const session={companyId:1,userId:user,role:'administrador'};
const payload={captureId:'650631cb-1945-4e62-ac1e-55e80a293cc0',customerId:customer,note:'No sustituir productos. Enviar presupuesto antes de avanzar.',decision:'confirm'};
test('abrir/importar nunca confirma y el piloto no se habilita a otros usuarios o empresas',()=>{
 assert.throws(()=>parseCaptureConfirmation({...payload,decision:undefined}));
 assert.throws(()=>parseCaptureConfirmation({...payload,note:'  '}));
 assert.equal(isCapturePilot(session),true);
 assert.equal(isCapturePilot({...session,userId:'b4877b9c-ccca-43ae-bd79-30f530485db7'}),false);
 assert.equal(isCapturePilot({...session,companyId:2}),false);
 assert.equal(isCapturePilot({...session,role:'vendedor'}),false);
 assert.equal(captureFragmentText('#nota='+encodeURIComponent('La Cascada: sin bolsas cristal.')),'La Cascada: sin bolsas cristal.');
 assert.equal(captureFragmentText(''),'');
 assert.throws(()=>captureFragmentText('#nota='+('x'.repeat(4001))));
});
test('foto falsa o demasiado grande se rechaza antes de leer con IA',()=>{
 assert.throws(()=>validateCapturePhoto('image/jpeg',new Uint8Array([1,2,3])));
 assert.throws(()=>validateCapturePhoto('text/html',new Uint8Array([255,216,255,0])));
 assert.throws(()=>validateCapturePhoto('image/jpeg',new Uint8Array(3*1024*1024+1)));
 validateCapturePhoto('image/jpeg',new Uint8Array([255,216,255,224]));
});
async function fixture(){
 const db=new PGlite();
 await db.exec(`CREATE TABLE clients(id uuid PRIMARY KEY,empresa_id bigint,display_name text,notes text,active boolean,updated_at timestamptz DEFAULT now()); CREATE TABLE audit_log(actor_id uuid,action text,entity_table text,entity_id text,old_data jsonb,new_data jsonb,empresa_id bigint);`);
 await db.query('INSERT INTO clients(id,empresa_id,display_name,notes,active) VALUES($1,1,$2,$3,true)',[customer,'LA CASCADA','Nota anterior que debe conservarse.']);
 return db;
}
test('confirmar anexa y audita una vez; reintentar no duplica ni sustituye contenido',async()=>{
 const db=await fixture();try{
  await db.exec('BEGIN');await appendCapturedNote(db,session,payload,'2026-12-04');await db.exec('COMMIT');
  await db.exec('BEGIN');const retry=await appendCapturedNote(db,session,payload,'2026-12-04');await db.exec('COMMIT');
  assert.equal(retry.alreadySaved,true);
  const note=(await db.query('SELECT notes FROM clients')).rows[0].notes;
  assert.match(note,/Nota anterior que debe conservarse/);
  assert.equal(note.split(payload.note).length-1,1);
  const rows=(await db.query('SELECT * FROM audit_log')).rows;assert.equal(rows.length,1);assert.equal(rows[0].actor_id,user);
  await assert.rejects(appendCapturedNote(db,session,{...payload,note:'Otra nota'},'2026-12-04'),/otros datos/);
 }finally{await db.close();}
});
test('no se puede anexar al cliente de otra empresa ni a uno inactivo',async()=>{
 const db=await fixture();try{
  await assert.rejects(appendCapturedNote(db,{...session,companyId:2},payload,'2026-12-04'),/no disponible/);
  await db.query('UPDATE clients SET active=false');
  await assert.rejects(appendCapturedNote(db,session,payload,'2026-12-04'),/no disponible/);
  assert.equal((await db.query('SELECT * FROM audit_log')).rows.length,0);
 }finally{await db.close();}
});
