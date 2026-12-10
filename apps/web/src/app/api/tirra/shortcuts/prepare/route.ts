import { ApiError, handleApiError, ok } from '@/lib/api-response';
import { CaptureError } from '@/lib/tirra-capture-domain';
import { readCapturePreview } from '@/lib/tirra-capture-preview';
import { searchCaptureCustomers } from '@/lib/tirra-capture-access';
import { requireShortcutDevice, shortcutSecret } from '@/lib/tirra-shortcuts-auth';
import { signShortcutDraft } from '@/lib/tirra-shortcuts-core';
import {prepareShortcutProspect} from '@/lib/tirra-shortcut-prospects';
export const runtime = 'nodejs';
export const maxDuration = 45;
export async function POST(request: Request) {
  try {
    const { principal, session } = await requireShortcutDevice(request);
    const preview = await readCapturePreview(request,true);
    if(preview.intent && preview.intent!=='customer_note'){
      const response=ok(await prepareShortcutProspect(session,principal,preview,shortcutSecret()));response.headers.set('Cache-Control','private, no-store');return response;
    }
    if(!preview.note.trim())throw new ApiError(422,'No encontré una observación para guardar.');
    const customers = await searchCaptureCustomers(session, preview.customerHint, true);
    if (!customers.length) throw new ApiError(422, 'No identifiqué un cliente autorizado. Repetí la nota incluyendo el nombre completo de su ficha.');
    const choices: Record<string, { draft: string; summary: string }> = {};
    const labels = new Set<string>();
    for (const c of customers) {
      const label = [c.name, c.legalName !== c.name ? c.legalName : '', c.address, c.taxId ? 'CUIT ' + c.taxId : ''].filter(Boolean).join(' · ');
      const identity = label.normalize('NFKC').toLocaleLowerCase('es').replace(/\s+/g, ' ').trim();
      if (labels.has(identity)) throw new ApiError(422, 'Hay fichas de cliente indistinguibles. Completá su dirección o CUIT en el ERP antes de guardar por Atajos.');
      labels.add(identity);
      choices[label] = {
        draft: signShortcutDraft(principal, { customerId: c.id, note: preview.note, warnings: preview.warnings, sourceHash: preview.sourceHash }, shortcutSecret()),
        summary: `Cliente: ${label}.\n${preview.note}${preview.warnings.length ? '\nATENCIÓN: ' + preview.warnings.join('. ') + '. Si falta aclarar algo, cancelá y repetí la nota.' : ''}\n¿Confirmás guardar esta observación?`,
      };
    }
    const response = ok({ choices, message: 'Elegí el cliente y revisá el resumen antes de confirmar.' });
    response.headers.set('Cache-Control', 'private, no-store'); return response;
  } catch (e) { return handleApiError(e instanceof CaptureError ? new ApiError(e.status, e.message) : e); }
}
