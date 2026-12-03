import { transcribe } from "ai";
import { parseBuffer } from "music-metadata";
import { ApiError, handleApiError, ok } from "@/lib/api-response";
import { requireApiSession } from "@/lib/route-auth";
import {
  TIRRA_AUDIO_MAX_BYTES,
  normalizeAudioMediaType,
  validateAudioForTranscription,
} from "@/lib/supervisor-lab/audio-input";
import { assertSupervisorAiConfigured } from "@/lib/supervisor-lab/availability";

export const runtime = "nodejs";
export const maxDuration = 45;

const DEFAULT_TRANSCRIPTION_MODEL = "openai/gpt-4o-mini-transcribe";

export async function POST(request: Request) {
  try {
    await requireApiSession();
    try {
      assertSupervisorAiConfigured();
    } catch {
      throw new ApiError(503, "LA TIRRA no está configurada para transcribir audio");
    }

    const form = await request.formData();
    const audio = form.get("audio");
    if (!(audio instanceof File)) throw new ApiError(400, "No se recibió un audio");
    if (audio.size <= 0) throw new ApiError(400, "El audio está vacío");
    if (audio.size > TIRRA_AUDIO_MAX_BYTES) throw new ApiError(413, "El audio no puede superar 12 MB");
    const mediaType = normalizeAudioMediaType(audio.type);
    if (!mediaType) throw new ApiError(415, "El formato del audio no es compatible");

    const bytes = new Uint8Array(await audio.arrayBuffer());
    try {
      validateAudioForTranscription({ mediaType, bytes });
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : "Audio inválido");
    }

    let durationSeconds: number | null = null;
    try {
      const metadata = await parseBuffer(bytes, { mimeType: mediaType, size: bytes.byteLength }, { duration: true });
      durationSeconds = metadata.format.duration ?? null;
    } catch (error) {
      console.warn("TIRRA audio duration metadata unavailable; continuing with validated container", {
        mediaType,
        bytes: bytes.byteLength,
        error: error instanceof Error ? error.message : "unknown parser error",
      });
    }
    try {
      validateAudioForTranscription({ mediaType, bytes, durationSeconds });
    } catch (error) {
      throw new ApiError(400, error instanceof Error ? error.message : "Audio inválido");
    }

    const result = await transcribe({
      model: process.env.SUPERVISOR_TRANSCRIPTION_MODEL || DEFAULT_TRANSCRIPTION_MODEL,
      audio: bytes,
      providerOptions: {
        openai: {
          language: "es",
          prompt: "ERP Starlim. Vocabulario posible: LA TIRRA, prospecto, recordatorio, cliente, pedido, presupuesto, cuenta corriente.",
        },
      },
      maxRetries: 1,
      abortSignal: request.signal,
    });
    const transcript = result.text.trim();
    if (!transcript) throw new ApiError(422, "No pudimos entender el audio. Probá nuevamente o escribí el mensaje");
    return ok({ transcript });
  } catch (error) {
    return handleApiError(error);
  }
}

