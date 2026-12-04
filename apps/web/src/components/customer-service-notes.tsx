export function CustomerServiceNotes({notes}:{notes?:string}){
  if(!notes?.trim())return null;
  return <aside className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><h2 className="mb-2 font-bold">Preferencias y observaciones del cliente</h2><p className="max-h-64 overflow-y-auto whitespace-pre-wrap">{notes}</p><p className="mt-3 text-xs font-semibold">Revisalas antes de cotizar, sustituir productos o avanzar con el pedido.</p></aside>;
}
