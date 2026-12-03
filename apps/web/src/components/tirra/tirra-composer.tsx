"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AppIcon, Button, Textarea } from "@/components/ui";
import type { TirraChatController } from "@/components/tirra/tirra-chat-controller";
import { useAudioRecorder } from "@/components/tirra/use-audio-recorder";

export function TirraComposer({
  controller,
  variant,
  expandedChat = false,
  onToggleExpanded,
  onActivityChange,
}: {
  controller: TirraChatController;
  variant: "page" | "floating";
  expandedChat?: boolean;
  onToggleExpanded?: () => void;
  onActivityChange?: (active: boolean) => void;
}) {
  const [input, setInput] = useState("");
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState("");
  const [reviewReady, setReviewReady] = useState(false);
  const processedBlob = useRef<Blob | null>(null);
  const recorder = useAudioRecorder({ maxSeconds: 90 });

  useEffect(() => {
    if (recorder.state !== "stopped" || !recorder.blob || processedBlob.current === recorder.blob) return;
    processedBlob.current = recorder.blob;
    const controller = new AbortController();
    void (async () => {
      setTranscribing(true);
      setTranscriptionError("");
      try {
        const extension = recorder.mediaType.includes("ogg") ? "ogg" : recorder.mediaType.includes("mp4") ? "m4a" : "webm";
        const form = new FormData();
        form.append("audio", recorder.blob!, `tirra-audio.${extension}`);
        const response = await fetch("/api/supervisor-lab/transcribe", { method: "POST", body: form, signal: controller.signal });
        const body = await response.json() as { ok?: boolean; transcript?: string; error?: string };
        if (!response.ok || !body.transcript) throw new Error(body.error || "No pudimos transcribir el audio");
        setInput(body.transcript);
        setReviewReady(true);
      } catch (error) {
        if (!controller.signal.aborted) setTranscriptionError(error instanceof Error ? error.message : "No pudimos transcribir el audio");
      } finally {
        if (!controller.signal.aborted) setTranscribing(false);
      }
    })();
    return () => controller.abort();
  }, [recorder.blob, recorder.mediaType, recorder.state]);

  function submitText(text: string) {
    if (controller.submitText(text)) {
      setInput("");
      setReviewReady(false);
      processedBlob.current = null;
      recorder.reset();
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitText(input);
  }

  const recording = recorder.state === "recording";
  const voiceStatus = transcribing
    ? "Transcribiendo audio…"
    : recording
      ? `Grabando ${recorder.duration} de 90 segundos`
      : reviewReady
        ? "Transcripción lista. Revisala antes de enviar."
        : recorder.error || transcriptionError;
  const hasActiveVoiceDraft = recording || recorder.state === "requesting" || transcribing || reviewReady;

  useEffect(() => {
    onActivityChange?.(hasActiveVoiceDraft);
    return () => onActivityChange?.(false);
  }, [hasActiveVoiceDraft, onActivityChange]);

  return (
    <form className="grid min-w-0 gap-3 border-t border-[#d9e2ef] bg-[#f8fafc] p-3 sm:p-4" onSubmit={onSubmit}>
      <div className="flex min-w-0 items-end gap-2">
        <Textarea aria-label="Consulta para LA TIRRA ia.1.1" className="min-w-0 flex-1" disabled={controller.busy || controller.loadingHistory} maxLength={2000} onChange={(event) => { setInput(event.currentTarget.value); setReviewReady(false); }} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submitText(input); } }} placeholder="Escribí tu consulta…" rows={variant === "floating" ? 1 : 2} value={input} />
        <button
          aria-label={recording ? "Detener grabación" : "Grabar audio para LA TIRRA"}
          className={`flex min-h-11 min-w-11 items-center justify-center rounded-full border shadow-sm ${recording ? "border-[#fecaca] bg-[#fee2e2] text-[#b91c1c]" : "border-[#b9d4fb] bg-white text-[#075ac7]"}`}
          disabled={transcribing || recorder.state === "requesting" || controller.busy}
          onClick={() => { if (recording) recorder.stop(); else void recorder.start(); }}
          type="button"
        >
          <AppIcon name="microphone" />
        </button>
      </div>
      <div aria-live="polite" className="min-h-4 text-xs font-semibold text-[#64748b]">{voiceStatus}</div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {recording ? <Button onClick={recorder.cancel} size="sm" type="button" variant="secondary">Cancelar audio</Button> : null}
        {variant === "page" && onToggleExpanded && (controller.messages.length > 0 || expandedChat) ? <Button onClick={onToggleExpanded} size="sm" type="button" variant="secondary">{expandedChat ? "Volver al tamaño normal" : "Ampliar lectura"}</Button> : null}
        {controller.messages.length > 0 ? <Button disabled={controller.busy || controller.clearingHistory || controller.loadingHistory} onClick={() => void controller.startNewConversation()} size="sm" type="button" variant="secondary">{controller.clearingHistory ? "Borrando…" : "Nueva conversación"}</Button> : null}
        {controller.busy ? <Button onClick={() => void controller.stop()} type="button" variant="secondary">Detener</Button> : <Button disabled={!input.trim() || controller.loadingHistory || transcribing} type="submit">Enviar</Button>}
      </div>
    </form>
  );
}

