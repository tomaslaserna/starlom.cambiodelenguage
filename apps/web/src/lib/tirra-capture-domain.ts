import { z } from 'zod';

export const CAPTURE_TEXT_LIMIT = 4000;
export const CAPTURE_IMAGE_LIMIT = 3 * 1024 * 1024;
// Piloto autorizado: las dos cuentas existentes del solicitante. No es un rol nuevo.
const PILOT_USERS = new Set(['a16a5ccc-97b5-4e9b-89e5-2173ddc8886f','a486fbfe-243c-4954-8ae9-6dcd9df89278']);
export function isCapturePilot(s: { companyId: number; userId: string; role: string }) {
  return s.companyId === 1 && PILOT_USERS.has(s.userId) && ['jefe','administrador','Jefe','Jefe1','Admin'].includes(s.role);
}
export class CaptureError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const confirmation = z.object({
  captureId: z.string().uuid(), customerId: z.string().uuid(),
  note: z.string().trim().min(1).max(CAPTURE_TEXT_LIMIT), decision: z.literal('confirm'),
}).strict();
export type CaptureConfirmation = z.infer<typeof confirmation>;
export function parseCaptureConfirmation(value: unknown): CaptureConfirmation {
  const result = confirmation.safeParse(value);
  if (!result.success) throw new CaptureError(400,'Revisá el cliente, la nota y la confirmación antes de guardar.');
  return result.data;
}
export function captureFragmentText(fragment: string) {
  const value = new URLSearchParams(fragment.replace(/^#/, '')).get('nota')?.trim() ?? '';
  if (value.length > CAPTURE_TEXT_LIMIT) throw new CaptureError(400,'La nota supera los 4000 caracteres.');
  return value;
}
export function validateCapturePhoto(type: string, data: Uint8Array) {
  if (!data.length || data.length > CAPTURE_IMAGE_LIMIT) throw new CaptureError(413,'La foto debe pesar hasta 3 MB.');
  const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
  const png = [137,80,78,71,13,10,26,10].every((v,i) => data[i] === v);
  const webp = String.fromCharCode(...data.slice(0,4)) === 'RIFF' && String.fromCharCode(...data.slice(8,12)) === 'WEBP';
  if (!((type === 'image/jpeg' && jpeg) || (type === 'image/png' && png) || (type === 'image/webp' && webp))) throw new CaptureError(415,'Usá una foto JPG, PNG o WEBP válida.');
}
