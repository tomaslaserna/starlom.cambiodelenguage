'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import NextImage from 'next/image';
import { useAudioRecorder } from '@/components/tirra/use-audio-recorder';
import { captureFragmentText } from '@/lib/tirra-capture-domain';

type Customer={id:string;name:string;legalName:string};
type Preview={customerHint:string;note:string;warnings:string[]};
const button='min-h-12 rounded-xl bg-[#155a9a] px-4 py-3 font-semibold text-white disabled:opacity-40';
const secondary='min-h-12 rounded-xl border border-[#c9d8e5] bg-white px-4 py-3 font-semibold text-[#142b48] disabled:opacity-40';
const input='w-full rounded-xl border border-[#c9d8e5] bg-white p-3 text-base';
async function body(response:Response){const data=await response.json();if(!response.ok)throw new Error(data.error || 'No se pudo completar la operación.');return data;}
async function preparePhoto(file:File):Promise<File>{
  if(!file.type.startsWith('image/') || file.size>20*1024*1024)throw new Error('Elegí una foto de hasta 20 MB.');
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();image.src=url;await image.decode();
    const scale=Math.min(1,1800/Math.max(image.width,image.height));
    const canvas=document.createElement('canvas');canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
    const context=canvas.getContext('2d');if(!context)throw new Error('No se pudo preparar la foto.');
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
    if(!blob || blob.size>3*1024*1024)throw new Error('La foto es demasiado grande. Probá una toma más cercana de la nota.');
    return new File([blob],'nota.jpg',{type:'image/jpeg'});
  }finally{URL.revokeObjectURL(url);}
}
export function QuickCapture({displayName}:{displayName:string}){
  const [text,setText]=useState('');const [photo,setPhoto]=useState<File|null>(null);const [photoUrl,setPhotoUrl]=useState('');
  const [preview,setPreview]=useState<Preview|null>(null);const [note,setNote]=useState('');
  const [customers,setCustomers]=useState<Customer[]>([]);const [selected,setSelected]=useState('');const [search,setSearch]=useState('');
  const [reviewed,setReviewed]=useState(false);const [captureId,setCaptureId]=useState('');
  const [busy,setBusy]=useState('');const [error,setError]=useState('');const [saved,setSaved]=useState<{customerId:string;customerName:string}|null>(null);
  const generation=useRef(0);const request=useRef<AbortController|null>(null);const recorder=useAudioRecorder({maxSeconds:90});const processed=useRef<Blob|null>(null);
  const importedFragment=useRef<string|null>(null);const photoUrlRef=useRef('');
  const recordingState=recorder.state;const cancelRecording=recorder.cancel;
  useEffect(()=>{
    if(importedFragment.current===null)importedFragment.current=window.location.hash;
    const fragment=importedFragment.current;let active=true;
    queueMicrotask(()=>{if(!active)return;try{setText(captureFragmentText(fragment));}catch(e){setError((e as Error).message);}});
    if(window.location.hash)window.history.replaceState(null,'',window.location.pathname);
    return()=>{active=false;request.current?.abort();window.speechSynthesis?.cancel();if(photoUrlRef.current)URL.revokeObjectURL(photoUrlRef.current);};
  },[]);
  useEffect(()=>{
    const handler=()=>{if(document.hidden && ['requesting','recording'].includes(recordingState)){cancelRecording();setError('Grabación descartada al salir de la pantalla.');}};
    document.addEventListener('visibilitychange',handler);return()=>document.removeEventListener('visibilitychange',handler);
  },[recordingState,cancelRecording]);
  useEffect(()=>{
    if(recorder.state!=='stopped' || !recorder.blob || processed.current===recorder.blob)return;
    processed.current=recorder.blob;const version=generation.current;const abort=new AbortController();request.current=abort;
    setBusy('transcribe');setError('');
    const form=new FormData();form.append('audio',recorder.blob,recorder.mediaType.includes('mp4')?'nota.m4a':'nota.webm');
    void fetch('/api/supervisor-lab/transcribe',{method:'POST',body:form,signal:abort.signal}).then(body).then(data=>{
      if(version===generation.current){setText(data.transcript);setPreview(null);}
    }).catch(e=>{if(!abort.signal.aborted && version===generation.current)setError(e.message);}).finally(()=>{if(version===generation.current)setBusy('');});
  },[recorder.state,recorder.blob,recorder.mediaType]);
  function replacePhoto(next:File|null){if(photoUrlRef.current)URL.revokeObjectURL(photoUrlRef.current);photoUrlRef.current=next?URL.createObjectURL(next):'';setPhoto(next);setPhotoUrl(photoUrlRef.current);}
  function discard(){generation.current++;request.current?.abort();recorder.cancel();processed.current=null;window.speechSynthesis?.cancel();setText('');replacePhoto(null);setPreview(null);setNote('');setCustomers([]);setSelected('');setSearch('');setReviewed(false);setCaptureId('');setSaved(null);setError('');setBusy('');}
  async function choosePhoto(file:File){
    const version=++generation.current;request.current?.abort();recorder.cancel();replacePhoto(null);setBusy('photo');setError('');setPreview(null);
    try{const prepared=await preparePhoto(file);if(version===generation.current)replacePhoto(prepared);}catch(e){if(version===generation.current)setError((e as Error).message);}finally{if(version===generation.current)setBusy('');}
  }
  async function prepare(){
    const version=generation.current;const abort=new AbortController();request.current=abort;setBusy('prepare');setError('');setPreview(null);setReviewed(false);
    const form=new FormData();form.append('text',text);if(photo)form.append('photo',photo);
    try{const data=await body(await fetch('/api/tirra/capture/preview',{method:'POST',body:form,signal:abort.signal}));
      if(version!==generation.current)return;setPreview(data.preview);setNote(data.preview.note);setCustomers(data.customers);setSelected(data.customers.length===1?data.customers[0].id:'');setSearch(data.preview.customerHint);setCaptureId(crypto.randomUUID());
    }catch(e){if(!abort.signal.aborted && version===generation.current)setError((e as Error).message);}finally{if(version===generation.current)setBusy('');}
  }
  async function findCustomer(){
    setBusy('search');setError('');const abort=new AbortController();request.current=abort;const version=generation.current;
    try{const data=await body(await fetch('/api/tirra/capture/preview?search='+encodeURIComponent(search),{cache:'no-store',signal:abort.signal}));if(version===generation.current){setCustomers(data.customers);setSelected(data.customers.length===1?data.customers[0].id:'');}}
    catch(e){if(!abort.signal.aborted && version===generation.current)setError((e as Error).message);}finally{if(version===generation.current)setBusy('');}
  }
  const customer=customers.find(c=>c.id===selected);
  async function save(){
    if(!customer || !note.trim() || busy)return;setBusy('save');setError('');
    try{const data=await body(await fetch('/api/tirra/capture/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({captureId,customerId:selected,note,decision:'confirm'})}));setSaved(data.result);replacePhoto(null);setText('');recorder.reset();}
    catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  return <main className="min-h-screen bg-[#f3f7fb] px-4 py-5 text-[#142b48]"><div className="mx-auto grid max-w-xl gap-5">
    <header className="flex items-center justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wide text-[#155a9a]">Piloto personal · {displayName}</p><h1 className="text-2xl font-bold">Nota para LA TIRRA</h1></div><Link className="underline" href="/">ERP</Link></header>
    <p className="rounded-xl border border-[#c9d8e5] bg-white p-4 text-sm">Abrir esta pantalla no activa el micrófono. Nada se agrega al cliente hasta que revises y pulses <strong>Guardar observación</strong>.</p>
    {error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-red-900">{error}</p>}
    {saved ? <section className="grid gap-4 rounded-xl bg-white p-5"><h2 className="text-xl font-bold">Observación guardada en {saved.customerName}</h2><p>Se anexó a las observaciones existentes.</p><a className={button+' text-center'} href={'/customers/'+saved.customerId}>Ver ficha del cliente</a><button className={secondary} type="button" onClick={discard}>Nueva nota</button></section> : <>
      <section className="grid gap-3 rounded-xl bg-white p-4"><h2 className="font-bold">1. Foto, dictado o texto</h2>
        <div className="grid grid-cols-2 gap-2"><label className={secondary+' cursor-pointer text-center'}>Sacar foto<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={Boolean(busy) || recorder.state==='recording'} onChange={e=>{const file=e.target.files?.[0];if(file)void choosePhoto(file);e.target.value='';}} /></label><label className={secondary+' cursor-pointer text-center'}>Elegir foto<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(busy) || recorder.state==='recording'} onChange={e=>{const file=e.target.files?.[0];if(file)void choosePhoto(file);e.target.value='';}} /></label></div>
        {photoUrl && <div className="grid gap-2"><a href={photoUrl} target="_blank" rel="noreferrer" className="text-sm underline"><NextImage src={photoUrl} alt="Foto seleccionada para esta nota" width={480} height={640} unoptimized className="mb-2 max-h-64 w-full object-contain" />Ver foto en tamaño completo</a><button className={secondary} type="button" disabled={Boolean(busy)} onClick={()=>{replacePhoto(null);setPreview(null);}}>Quitar foto</button></div>}
        <label htmlFor="capture-text" className="text-sm font-semibold">Qué querés registrar (podés agregar el nombre del cliente)</label><textarea id="capture-text" className={input} rows={5} maxLength={4000} value={text} disabled={Boolean(busy) || recorder.state==='recording'} onChange={e=>{setText(e.target.value);setPreview(null);}} placeholder="Nombre del cliente: preferencias de productos, presentaciones o abastecimiento…" />
        <div className="flex flex-wrap gap-2"><button className={secondary} type="button" disabled={Boolean(busy) || recorder.state==='requesting'} onClick={()=>{setError('');if(recorder.state==='recording')recorder.stop();else{setPreview(null);void recorder.start();}}}>{recorder.state==='recording'?`Detener dictado (${recorder.duration} s)`:'Grabar un dictado'}</button>{recorder.state==='recording' && <button className={secondary} type="button" onClick={recorder.cancel}>Descartar audio</button>}</div>
        {recorder.error && <p role="alert" className="text-sm text-red-800">{recorder.error}</p>}
        <button className={button} type="button" disabled={Boolean(busy) || recorder.state==='recording' || recorder.state==='requesting' || (!photo && text.trim().length<3)} onClick={()=>void prepare()}>Leer y preparar nota</button>
      </section>
      {preview && <section className="grid gap-3 rounded-xl border border-[#c9d8e5] bg-white p-4"><h2 className="font-bold">2. Revisar cliente y observación</h2>
        {preview.warnings.length>0 && <div className="rounded-lg bg-amber-50 p-3"><p className="font-bold">Puntos a aclarar</p><ul className="list-disc pl-5">{preview.warnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul><label className="mt-3 flex gap-2"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)} />Revisé y aclaré estos puntos en la nota.</label></div>}
        <label htmlFor="capture-search" className="text-sm font-semibold">Buscar cliente</label><div className="flex gap-2"><input id="capture-search" className={input} maxLength={160} value={search} disabled={Boolean(busy)} onChange={e=>setSearch(e.target.value)} /><button className={secondary} type="button" disabled={Boolean(busy) || search.trim().length<2} onClick={()=>void findCustomer()}>Buscar</button></div>
        <label htmlFor="capture-customer" className="text-sm font-semibold">Cliente donde se guardará</label><select id="capture-customer" className={input} value={selected} disabled={Boolean(busy)} onChange={e=>setSelected(e.target.value)}><option value="">Elegí el cliente</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.legalName && c.legalName!==c.name?' · '+c.legalName:''}</option>)}</select>
        {!customers.length && <p className="text-sm">No encontramos una coincidencia. Buscá el nombre de la ficha.</p>}
        <label htmlFor="capture-note" className="text-sm font-semibold">Nota que se anexará</label><textarea id="capture-note" className={input} rows={9} maxLength={4000} value={note} disabled={Boolean(busy)} onChange={e=>setNote(e.target.value)} />
        <button className={secondary} type="button" disabled={!customer || !note.trim() || Boolean(busy)} onClick={()=>{window.speechSynthesis?.cancel();const speech=new SpeechSynthesisUtterance(`Cliente: ${customer?.name}. ${note}`);speech.lang='es-AR';window.speechSynthesis?.speak(speech);}}>Escuchar resumen</button>
        <button className={button} type="button" disabled={!customer || !note.trim() || Boolean(busy) || (preview.warnings.length>0 && !reviewed)} onClick={()=>void save()}>Guardar observación{customer?' en '+customer.name:''}</button>
      </section>}
      <button className={secondary} type="button" disabled={busy==='save'} onClick={discard}>Descartar todo</button>
    </>}
    {busy && <p role="status" className="font-semibold">{busy==='save'?'Guardando observación confirmada…':busy==='prepare'?'Leyendo y preparando la nota, sin guardarla…':busy==='transcribe'?'Transcribiendo dictado, sin guardarlo…':'Preparando…'}</p>}
    <details className="rounded-xl bg-white p-4 text-sm"><summary className="cursor-pointer font-bold">Configurar Siri y acceso rápido</summary><div className="mt-3 grid gap-3"><p>Primera prueba: en Atajos, creá uno llamado <strong>Nota para la Tirra</strong>. Agregá la acción <strong>Abrir URLs</strong> con este enlace:</p><p className="break-all select-all font-semibold">https://starlim.vercel.app/tirra/rapido</p><p>Después decí: «Siri, nota para la Tirra». Se abre esta pantalla; elegís foto o dictado. Si la sesión venció, primero tendrás que ingresar al ERP en Safari.</p><p><strong>Otro atajo opcional, llamado Dictar para la Tirra:</strong> agregá Dictar texto → Codificar URL → un Texto con <code>https://starlim.vercel.app/tirra/rapido#nota=</code> y la variable codificada → Abrir URLs. El texto se carga para revisar; no se envía ni se guarda solo.</p><p><strong>Compartir una foto:</strong> creá otro atajo que reciba Imágenes desde la hoja Compartir → Extraer texto de la imagen → Codificar URL → abrir el mismo enlace con <code>#nota=</code> y ese texto. La lectura manuscrita puede tener errores: revisá la nota.</p><p><strong>Doble toque opcional:</strong> Ajustes → Accesibilidad → Tocar → Tocar atrás → elegí el atajo simple que solo abre esta pantalla. No lo asocies al atajo que comienza dictando. Recomendamos dejarlo desactivado durante la primera prueba.</p></div></details>
  </div></main>;
}
