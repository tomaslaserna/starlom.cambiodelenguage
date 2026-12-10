'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
type Device = { id: string; label: string; expiresAt: string; revokedAt: string | null; lastUsedAt: string | null;capabilities?:string[] };
const base = 'https://starlim.vercel.app/api/tirra/shortcuts/';
const management = '/api/tirra/shortcuts/devices';
const button = 'min-h-12 rounded-xl bg-[#155a9a] px-4 py-3 font-semibold text-white disabled:opacity-40';
const secondary = 'min-h-12 rounded-xl border border-[#c9d8e5] bg-white px-4 py-3 font-semibold text-[#142b48] disabled:opacity-40';
const date = (value: string) => new Date(value).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
async function responseBody(response: Response) {
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.'); return data;
}
export function ShortcutSetup({ displayName }: { displayName: string }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [label, setLabel] = useState('iPhone de Augusto');
  const [enableProspects,setEnableProspects]=useState(false);
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    fetch(management, { cache: 'no-store', signal: abort.signal }).then(responseBody).then(d => setDevices(d.devices)).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, []);
  async function command(payload: { action: 'create'; label: string; enableProspects?:boolean } | { action: 'revoke'; id: string }) {
    setBusy(true); setError(''); setMessage('');
    try {
      const data = await responseBody(await fetch(management, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));
      if (data.device) { setCredential('Bearer ' + data.device.token); setMessage('Vinculación creada. Copiá la clave en tu atajo antes de cerrar esta página.'); }
      else { setCredential(''); setMessage('Vinculación revocada. Ese atajo ya no puede acceder.'); }
      const list = await responseBody(await fetch(management, { cache: 'no-store' })); setDevices(list.devices);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function copyCredential() {
    try { await navigator.clipboard.writeText(credential); setMessage('Clave copiada. Pegala únicamente en el encabezado Authorization de tu atajo.'); }
    catch { setError('No pudimos copiar. Seleccioná el texto de la clave y copialo manualmente.'); }
  }
  return <main className="min-h-screen bg-[#f3f7fb] px-4 py-5 text-[#142b48]"><div className="mx-auto grid max-w-2xl gap-5">
    <header className="flex items-center justify-between gap-4"><div><p className="text-xs font-bold uppercase text-[#155a9a]">Prueba personal · {displayName}</p><h1 className="text-2xl font-bold">Siri y Atajos con LA TIRRA</h1></div><Link href="/" className="underline">ERP</Link></header>
    <p className="rounded-xl bg-white p-4">Esta página se usa para la configuración inicial y para revocar el acceso. Después, el atajo envía el dictado directamente, sin abrir el ERP. La instalación y la prueba de Siri se hacen en tu iPhone.</p>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{error}</p>}
    {message && <p role="status" className="rounded-xl bg-green-50 p-4 text-green-900">{message}</p>}
    <section className="grid gap-3 rounded-xl bg-white p-4"><h2 className="text-lg font-bold">1. Vincular tu iPhone por 30 días</h2><label htmlFor="device-label">Nombre del dispositivo</label><input id="device-label" className="rounded-lg border p-3 text-base" value={label} maxLength={80} disabled={busy} onChange={e => setLabel(e.target.value)} />
      <p className="text-sm">Permite preparar y confirmar observaciones de clientes con tus permisos actuales. Podés revocarlo abajo. La clave puede sincronizarse con tus Atajos por iCloud: no compartas el atajo con la clave incorporada.</p>
      <label className="flex items-start gap-3 rounded-lg border p-3 text-sm"><input type="checkbox" checked={enableProspects} disabled={busy||Boolean(credential)} onChange={e=>setEnableProspects(e.target.checked)} /><span><strong>Crear y asignar prospectos</strong><br />Habilita altas con vendedor y asignaciones de prospectos registrados del CRM. Requiere Administrador/Jefe, vendedor activo y confirmación. Las vinculaciones anteriores mantienen únicamente observaciones.</span></label>
      <button type="button" className={button} disabled={busy || Boolean(credential) || label.trim().length < 2} onClick={() => void command({ action: 'create', label,enableProspects })}>Crear vinculación de mi iPhone</button>
      {credential && <div className="grid gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3"><p className="font-bold">Clave personal: se muestra una sola vez</p><textarea aria-label="Clave para Authorization" className="w-full break-all rounded border bg-white p-3 font-mono text-sm" rows={4} readOnly value={credential} spellCheck={false} autoComplete="off" /><button type="button" className={secondary} onClick={() => void copyCredential()}>Copiar Authorization completo</button><p className="text-sm">No la envíes por chat. Si la perdés, revocá esta vinculación y creá otra.</p><button type="button" className={secondary} onClick={() => setCredential('')}>Ya la guardé: ocultar clave</button></div>}
      <ul className="grid gap-3">{devices.map(d => <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"><span><strong>{d.label}</strong><br /><span className="text-sm">{d.revokedAt ? 'Revocada' : 'Vence ' + date(d.expiresAt)}{d.capabilities?.includes('prospects')?' · Observaciones y prospectos':' · Solo observaciones'}{d.lastUsedAt ? ' · Último uso ' + date(d.lastUsedAt) : ''}</span></span>{!d.revokedAt && <button type="button" className={secondary} disabled={busy} onClick={() => void command({ action: 'revoke', id: d.id })}>Revocar</button>}</li>)}</ul>
    </section>
    <section className="grid gap-3 rounded-xl bg-white p-4"><h2 className="text-lg font-bold">2. Crear «Nota para la Tirra» en Atajos</h2><p>Usá la guía desplegable. Los nombres pueden variar ligeramente según el idioma de iOS 26.6. No uses la acción Abrir URL: elegí <strong>Obtener contenido de URL</strong>.</p>
      <details><summary className="cursor-pointer py-3 font-bold">Ver configuración de dictado</summary><ol className="list-decimal space-y-4 pl-6 text-sm">
        <li>En Atajos, pulsá + y nombralo <strong>Nota para la Tirra</strong>.</li>
        <li>Agregá <strong>Dictar texto</strong> en español. Decí el nombre del cliente y la preferencia; guardá su salida en la variable <strong>Nota</strong>.</li>
        <li>Agregá <strong>Obtener contenido de URL</strong>: <code className="break-all">{base}prepare</code>. Método POST. Encabezado <code>Authorization</code>: pegá la clave completa con Bearer. Cuerpo JSON: campo <code>text</code>, valor variable Nota.</li>
        <li><strong>Definir variable</strong>: llamá <strong>Preparación</strong> a la respuesta. Obtené el valor de diccionario <code>ok</code>. Si es falso: mostrá el valor <code>error</code> de Preparación y agregá <strong>Detener este atajo</strong>. No continúes con una respuesta de error.</li>
        <li>Obtené <code>choices</code> de Preparación. Agregá <strong>Seleccionar de la lista</strong> con ese resultado, selección única; guardá el diccionario de salida como <strong>Opción elegida</strong>. La lista muestra los nombres y entrega el valor seleccionado; no extraigas Todas las claves ni conviertas la opción a texto.</li>
        <li>De <strong>Opción elegida</strong>, obtené el valor de diccionario de la clave fija <code>summary</code>. Guardá el resultado como <strong>Resumen</strong>.</li>
        <li>Agregá <strong>Leer texto</strong> con Resumen. Después <strong>Mostrar alerta</strong>: título «Confirmar observación», contenido Resumen, <strong>Mostrar botón Cancelar activado</strong>. Si algo es incorrecto o ilegible, cancelá y repetí la nota aclarada. No uses Mostrar notificación para confirmar.</li>
        <li>Después de la alerta: de <strong>Opción elegida</strong>, obtené el valor de diccionario de la clave fija <code>draft</code>. Guardalo como <strong>Borrador</strong>.</li>
        <li>Agregá <strong>Obtener contenido de URL</strong>: <code className="break-all">{base}confirm</code>. Método POST. Mismo encabezado Authorization. Cuerpo JSON: <code>draft</code> = variable Borrador; <code>decision</code> = texto literal <code>confirm</code>.</li>
        <li>Guardá la respuesta como <strong>Resultado</strong>. Si su campo <code>ok</code> es falso, mostrá su campo <code>error</code> y detené el atajo. Si es verdadero, leé su campo <code>message</code>. Nunca pongas un «Guardado» fijo antes de comprobar la respuesta.</li>
      </ol></details>
      <p className="text-sm">Al ejecutarlo por primera vez, iOS puede pedir permiso para dictar y conectarse a starlim.vercel.app. Probalo primero desbloqueado y con el teléfono detenido. La confirmación inicial usa una alerta; la interacción por voz y con pantalla bloqueada todavía debe comprobarse en el iPhone.</p>
    </section>
    <section className="grid gap-3 rounded-xl bg-white p-4"><h2 className="text-lg font-bold">3. Foto desde Compartir</h2><details><summary className="cursor-pointer py-3 font-bold">Ver configuración de fotos</summary><div className="grid gap-3 text-sm"><p>Duplicá el atajo y nombralo <strong>Foto para la Tirra</strong>. En sus detalles, activá Mostrar en Compartir y permití únicamente Imágenes.</p><p>Reemplazá Dictar texto por recibir <strong>Entrada del atajo</strong>. Limitá a una imagen, agregá <strong>Redimensionar imagen</strong> a 1600 px de ancho y <strong>Convertir imagen</strong> a JPEG con metadatos desactivados.</p><p>En la llamada a prepare, cambiá el cuerpo JSON por <strong>Formulario</strong>: campo <code>photo</code> de tipo Archivo = imagen convertida; campo <code>text</code> de tipo Texto = «Preferencias del cliente de esta nota». No fijes el encabezado Content-Type; Atajos agrega el límite del formulario. Conservá Authorization.</p><p>Mantené el resto: elegir cliente, escuchar/ver resumen, cancelar o confirmar y verificar el resultado del servidor. Si la imagen supera 3 MB, reducí calidad o tamaño. Si no se identifica al cliente, agregá su nombre en el campo text.</p></div></details></section>
    <section className="grid gap-2 rounded-xl bg-white p-4"><h2 className="font-bold">Primera prueba</h2><p>Con la capacidad de prospectos habilitada, podés decir «Asigná el prospecto El Molino a Francisco» o «Creá el prospecto El Molino, teléfono…, y asignalo a Francisco». El resumen muestra el responsable anterior y el nuevo; aceptar la alerta confirma la asignación. Si hay homónimos, aclarará qué dato falta. No cambia el vendedor de clientes activos.</p><p>Dictá una nota y cancelala: no debe guardarse. Luego probá una observación real, confirmala y verificá la ficha. La nota de La Cascada ya está guardada: no la repitas para probar.</p><p>Si no hay conexión, el atajo no puede enviar. Si el servidor alcanzó a guardar pero se perdió la respuesta, repetir la misma nota para el mismo cliente desde esta vinculación recupera el guardado anterior. Para agregar otra observación distinta, cambiá o ampliá el dictado. No se reenvía después automáticamente. El doble toque queda apagado durante el piloto.</p></section>
  </div></main>;
}
