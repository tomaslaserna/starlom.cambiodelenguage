export const TIRRA_AUDIO_MAX_BYTES = 12 * 1024 * 1024;
export const TIRRA_AUDIO_MAX_DURATION_SECONDS = 90;

const MEDIA_TYPES = new Map([
  ["audio/webm", "audio/webm"],
  ["video/webm", "audio/webm"],
  ["audio/ogg", "audio/ogg"],
  ["application/ogg", "audio/ogg"],
  ["audio/mp4", "audio/mp4"],
  ["video/mp4", "audio/mp4"],
  ["audio/x-m4a", "audio/mp4"],
]);

export function normalizeAudioMediaType(value: string): string | null {
  const base = String(value ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return MEDIA_TYPES.get(base) ?? null;
}

export function validateAudioMetadata(input: { mediaType: string; bytes: number; durationSeconds: number }) {
  const mediaType = normalizeAudioMediaType(input.mediaType);
  if (!mediaType) throw new Error("El formato del audio no es compatible");
  if (!Number.isFinite(input.bytes) || input.bytes <= 0) throw new Error("El audio está vacío");
  if (input.bytes > TIRRA_AUDIO_MAX_BYTES) throw new Error("El audio no puede superar 12 MB");
  if (!Number.isFinite(input.durationSeconds) || input.durationSeconds <= 0) throw new Error("No se pudo determinar la duración del audio");
  if (input.durationSeconds > TIRRA_AUDIO_MAX_DURATION_SECONDS) throw new Error("El audio no puede superar 90 segundos");
  return { mediaType, bytes: input.bytes, durationSeconds: input.durationSeconds };
}

