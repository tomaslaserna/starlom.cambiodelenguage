import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import { createDevice, claimDeviceRequest, revokeDevice, lockActiveDevice, signShortcutDraft, verifyShortcutDraft, captureSourceHash } from '../src/lib/tirra-shortcuts-core.ts';
import { appendCapturedNote } from '../src/lib/tirra-capture-core.ts';
const session={userId:'a486fbfe-243c-4954-8ae9-6dcd9df89278',companyId:1};
const customer='379dce16-81fd-4f35-a6b5-d5ba0452f991';
const now=new Date('2026-12-04T23:00:00Z');
const key='test-only-secret-not-used-outside-tests';
async function fixture(){const db=new PGlite();await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE starlim_app; CREATE TABLE profiles(id uuid PRIMARY KEY); CREATE TABLE empresas(id bigint PRIMARY KEY); CREATE TABLE clients(id uuid PRIMARY KEY,empresa_id bigint,display_name text,notes text,active boolean,updated_at timestamptz); CREATE TABLE audit_log(actor_id uuid,action text,entity_table text,entity_id text,old_data jsonb,new_data jsonb,empresa_id bigint);`);await db.exec(readFileSync(new URL('../../../supabase/migrations/20261204233314_tirra_shortcuts_devices.sql',import.meta.url),'utf8'));await db.query('INSERT INTO profiles VALUES($1)',[session.userId]);await db.exec('INSERT INTO empresas VALUES(1),(2)');await db.query('INSERT INTO clients VALUES($1,1,$2,$3,true,now())',[customer,'LA CASCADA','Anterior']);return db;}
test('la vinculación devuelve la clave una vez pero solo persiste su hash y tiene vencimiento',async()=>{
 const db=await fixture();try{const device=await createDevice(db,session,'iPhone Augusto',now);assert.match(device.token,/^tirra_[A-Za-z0-9_-]{43}$/);const row=(await db.query('select * from app_private.tirra_shortcut_devices')).rows[0];assert.equal(row.token_hash.includes(device.token),false);assert.equal(row.token_hash.length,64);assert.equal(new Date(row.expires_at).toISOString(),'2027-01-03T23:00:00.000Z');assert.equal((await claimDeviceRequest(db,device.token,now)).userId,session.userId);assert.equal((await db.query('select count(*)::int as n from audit_log')).rows[0].n,1);}finally{await db.close();}
});
test('clave inválida, vencida y revocada no puede preparar ni confirmar',async()=>{
 const db=await fixture();try{const d=await createDevice(db,session,'iPhone',now);await assert.rejects(claimDeviceRequest(db,'inventada',now));await assert.rejects(claimDeviceRequest(db,d.token,new Date('2027-01-04')));assert.equal(await revokeDevice(db,{...session,companyId:2},d.id,now),false);assert.equal(await revokeDevice(db,session,d.id,now),true);await assert.rejects(claimDeviceRequest(db,d.token,now));await assert.rejects(lockActiveDevice(db,{...session,deviceId:d.id},now));}finally{await db.close();}
});
test('el límite de preparación se conserva en base de datos entre solicitudes',async()=>{
 const db=await fixture();try{const d=await createDevice(db,session,'iPhone',now);for(let i=0;i<12;i++)await claimDeviceRequest(db,d.token,now);await assert.rejects(claimDeviceRequest(db,d.token,now),/Demasiadas/);await claimDeviceRequest(db,d.token,new Date(now.getTime()+61000));}finally{await db.close();}
});
test('no se emiten dispositivos ilimitados y los revocados liberan lugar',async()=>{const db=await fixture();try{const a=await createDevice(db,session,'Uno',now);await createDevice(db,session,'Dos',now);await assert.rejects(createDevice(db,session,'Tres',now),/Revocá/);await revokeDevice(db,session,a.id,now);await createDevice(db,session,'Tres',now);}finally{await db.close();}});
test('el borrador vincula usuario, dispositivo, empresa, cliente y nota; no admite alteración ni vencimiento',()=>{
 const principal={...session,deviceId:'650631cb-1945-4e62-ac1e-55e80a293cc0'};
 const draft=signShortcutDraft(principal,{customerId:customer,note:'Sin sustituciones.',warnings:[],sourceHash:'a'.repeat(64)},key,now);
 assert.equal(verifyShortcutDraft(draft,principal,key,now).note,'Sin sustituciones.');
 for(const p of [{...principal,companyId:2},{...principal,userId:customer},{...principal,deviceId:customer}])assert.throws(()=>verifyShortcutDraft(draft,p,key,now));
 assert.throws(()=>verifyShortcutDraft(draft+'x',principal,key,now));assert.throws(()=>verifyShortcutDraft(draft,principal,'wrong',now));assert.throws(()=>verifyShortcutDraft(draft,principal,key,new Date(now.getTime()+600001)));
});
test('dos confirmaciones del mismo borrador conservan una observación y una auditoría de captura',async()=>{
 const db=await fixture();try{const d=await createDevice(db,session,'iPhone',now);const p={...session,deviceId:d.id};const draft=signShortcutDraft(p,{customerId:customer,note:'Nota confirmada.',warnings:['Revisar presentación'],sourceHash:'a'.repeat(64)},key,now);const input=verifyShortcutDraft(draft,p,key,now);
 await assert.rejects(lockActiveDevice(db,{...p,userId:customer},now));
 for(let i=0;i<2;i++){await db.exec('BEGIN');await lockActiveDevice(db,p,now);const {sourceHash,...confirmation}=input;assert.equal(sourceHash,'a'.repeat(64));await appendCapturedNote(db,session,{...confirmation,decision:'confirm'},'2026-12-04');await db.exec('COMMIT');}
 const row=(await db.query('select notes from clients')).rows[0];assert.equal(row.notes.split('Nota confirmada.').length-1,1);assert.match(row.notes,/Anterior/);assert.equal((await db.query("select count(*)::int as n from audit_log where action='tirra.capture.confirmed'")).rows[0].n,1);
 }finally{await db.close();}
});

test('reiniciar el atajo después de perder la respuesta no duplica la misma captura',async()=>{
 const db=await fixture();try{const d=await createDevice(db,session,'iPhone',now);const p={...session,deviceId:d.id};const sourceHash=captureSourceHash('La Cascada: sin sustituciones.');
 for(let i=0;i<2;i++){const signed=signShortcutDraft(p,{customerId:customer,note:i?'Redacción distinta de la IA.':'Sin sustituir.',warnings:[],sourceHash},key,now);const {sourceHash:source,...input}=verifyShortcutDraft(signed,p,key,now);await db.exec('BEGIN');await appendCapturedNote(db,session,{...input,decision:'confirm'},'2026-12-04',{deviceId:d.id,sourceHash:source});await db.exec('COMMIT');}
 assert.equal((await db.query("select count(*)::int as n from audit_log where action='tirra.capture.confirmed'")).rows[0].n,1);assert.doesNotMatch((await db.query('select notes from clients')).rows[0].notes,/Redacción distinta/);
 }finally{await db.close();}
});
test('dictado igual con puntuación distinta conserva identidad; cambiar la instrucción o la foto la cambia',()=>{
 assert.equal(captureSourceHash('La Cascada: SIN bolsas.'),captureSourceHash('la cascada sin bolsas'));assert.notEqual(captureSourceHash('Sin bolsas'),captureSourceHash('Con bolsas'));assert.notEqual(captureSourceHash('Cliente',new Uint8Array([1])),captureSourceHash('Cliente',new Uint8Array([2])));
});

test('la migración mantiene las claves fuera de anon/authenticated y no permite borrado al runtime',async()=>{
 const db=await fixture();try{await createDevice(db,session,'iPhone',now);for(const role of ['anon','authenticated']){await db.exec('SET ROLE '+role);await assert.rejects(db.query('select * from app_private.tirra_shortcut_devices'),/permission denied/);await db.exec('RESET ROLE');}
 await db.exec('SET ROLE starlim_app');assert.equal((await db.query('select count(*)::int as n from app_private.tirra_shortcut_devices')).rows[0].n,1);await assert.rejects(db.query('delete from app_private.tirra_shortcut_devices'),/permission denied/);await db.exec('RESET ROLE');
 }finally{await db.close();}
});

test('el rechazo distingue formato, firma, vencimiento y vinculación sin exponer el código recibido',()=>{
 const principal={...session,deviceId:'650631cb-1945-4e62-ac1e-55e80a293cc0'};
 const draft=signShortcutDraft(principal,{customerId:customer,note:'No enviar bolsas cristal.',warnings:[],sourceHash:'a'.repeat(64)},key,now);
 const cases=[
  [JSON.stringify(draft),principal,key,now,'DRAFT_FORMAT_QUOTED'],
  [JSON.stringify({draft}),principal,key,now,'DRAFT_FORMAT_OBJECT'],
  [JSON.stringify([draft]),principal,key,now,'DRAFT_FORMAT_ARRAY'],
  ['\n'+draft,principal,key,now,'DRAFT_FORMAT_WHITESPACE'],
  [draft,principal,'wrong-secret-of-sufficient-length',now,'DRAFT_SIGNATURE'],
  [draft,{...principal,deviceId:customer},key,now,'DRAFT_BINDING'],
  [draft,principal,key,new Date(now.getTime()+600001),'DRAFT_EXPIRED'],
 ];
 for(const [token,owner,secret,date,reason] of cases)assert.throws(()=>verifyShortcutDraft(token,owner,secret,date),e=>e.reason===reason && !e.message.includes(draft) && !e.message.includes('No enviar bolsas cristal.'));
});

test('el diagnóstico de formato informa vacío, longitud y cantidad de bloques sin devolver el contenido',()=>{
 const p={...session,deviceId:'650631cb-1945-4e62-ac1e-55e80a293cc0'};
 for(const [token,expected] of [['',/vacío/],['eyJabc.def',/caracteres: 10; bloques: 2; firma: 3/],['valor que no es un codigo',/espacios/]])assert.throws(()=>verifyShortcutDraft(token,p,key,now),e=>expected.test(e.message) && !e.message.includes('eyJabc.def'));
});

test('las capacidades quedan explícitas por vinculación y no entran en el borrador firmado de observaciones',async()=>{const db=await fixture();try{await db.exec("ALTER TABLE app_private.tirra_shortcut_devices ADD COLUMN capabilities text[] NOT NULL DEFAULT ARRAY['customer_notes']::text[]");const old=await createDevice(db,session,'Anterior',now),expanded=await createDevice(db,session,'Ampliada',now,true);assert.deepEqual((await claimDeviceRequest(db,old.token,now)).capabilities,['customer_notes']);const p=await claimDeviceRequest(db,expanded.token,now);assert.deepEqual(p.capabilities,['customer_notes','prospects']);const token=signShortcutDraft(p,{customerId:customer,note:'Sin bolsas.',warnings:[],sourceHash:'a'.repeat(64)},key,now);assert.equal(verifyShortcutDraft(token,p,key,now).note,'Sin bolsas.');}finally{await db.close();}});
