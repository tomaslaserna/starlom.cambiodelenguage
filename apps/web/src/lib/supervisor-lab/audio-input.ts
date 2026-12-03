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

function startsWith(bytes: Uint8Array, signature: number[], offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function hasExpectedContainer(mediaType: string, bytes: Uint8Array) {
  if (mediaType === "audio/webm") return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
  if (mediaType === "audio/ogg") return startsWith(bytes, [0x4f, 0x67, 0x67, 0x53]);
  if (mediaType === "audio/mp4") return startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4);
  return false;
}

export function validateAudioForTranscription(input: {
  mediaType: string;
  bytes: Uint8Array;
  durationSeconds?: number | null;
}) {
  const mediaType = normalizeAudioMediaType(input.mediaType);
  if (!mediaType) throw new Error("El formato del audio no es compatible");
  if (input.bytes.byteLength <= 0) throw new Error("El audio está vacío");
  if (input.bytes.byteLength > TIRRA_AUDIO_MAX_BYTES) throw new Error("El audio no puede superar 12 MB");
  if (!hasExpectedContainer(mediaType, input.bytes)) throw new Error("El contenido del audio no coincide con su formato");
  if (input.durationSeconds != null && Number.isFinite(input.durationSeconds) && input.durationSeconds > 0) {
    validateAudioMetadata({ mediaType, bytes: input.bytes.byteLength, durationSeconds: input.durationSeconds });
  }
  return { mediaType, bytes: input.bytes.byteLength };
}

