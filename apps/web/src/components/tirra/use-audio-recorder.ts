"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type AudioRecorderState = "idle" | "requesting" | "recording" | "stopped" | "error";

const MIME_PREFERENCES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
];

function supportedMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  return MIME_PREFERENCES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

export function useAudioRecorder({ maxSeconds = 90 }: { maxSeconds?: number } = {}) {
  const [state, setState] = useState<AudioRecorderState>("idle");
  const [duration, setDuration] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [mediaType, setMediaType] = useState("");
  const [error, setError] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);
  const requestGenerationRef = useRef(0);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const cleanup = useCallback(() => {
    stopTimer();
    stopTracks();
    recorderRef.current = null;
  }, [stopTimer, stopTracks]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder?.state === "recording") recorder.stop();
    else cleanup();
  }, [cleanup]);

  const reset = useCallback(() => {
    requestGenerationRef.current += 1;
    cancelledRef.current = true;
    cleanup();
    chunksRef.current = [];
    setBlob(null);
    setMediaType("");
    setDuration(0);
    setError("");
    setState("idle");
  }, [cleanup]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    requestGenerationRef.current += 1;
    const recorder = recorderRef.current;
    if (recorder?.state === "recording") recorder.stop();
    reset();
  }, [reset]);

  const start = useCallback(async () => {
    const generation = ++requestGenerationRef.current;
    cleanup();
    chunksRef.current = [];
    cancelledRef.current = false;
    setBlob(null);
    setDuration(0);
    setError("");
    setState("requesting");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Este navegador no permite grabar audio. Podés seguir escribiendo.");
      setState("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || cancelledRef.current || generation !== requestGenerationRef.current || (typeof document !== 'undefined' && document.hidden)) {
        stream.getTracks().forEach((track) => track.stop());
        if (mountedRef.current && generation === requestGenerationRef.current) setState('idle');
        return;
      }
      streamRef.current = stream;
      const mimeType = supportedMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (generation === requestGenerationRef.current && !cancelledRef.current && event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        if (generation !== requestGenerationRef.current) { stream.getTracks().forEach(track=>track.stop()); return; }
        const actualType = recorder.mimeType || mimeType || "audio/webm";
        const result = new Blob(chunksRef.current, { type: actualType });
        cleanup();
        if (!mountedRef.current) return;
        if (cancelledRef.current) {
          chunksRef.current = [];
          setState("idle");
          return;
        }
        if (!result.size) {
          setError("No se detectó audio. Probá grabar nuevamente.");
          setState("error");
          return;
        }
        setBlob(result);
        setMediaType(actualType);
        setState("stopped");
      };
      recorder.start(250);
      startedAtRef.current = Date.now();
      setState("recording");
      timerRef.current = window.setInterval(() => {
        const seconds = Math.min(maxSeconds, Math.floor((Date.now() - startedAtRef.current) / 1000));
        setDuration(seconds);
        if (seconds >= maxSeconds && recorder.state === "recording") recorder.stop();
      }, 250);
    } catch {
      if (!mountedRef.current || cancelledRef.current || generation !== requestGenerationRef.current) return;
      cleanup();
      setError("No pudimos acceder al micrófono. Revisá el permiso o escribí tu consulta.");
      setState("error");
    }
  }, [cleanup, maxSeconds]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      requestGenerationRef.current += 1;
      const recorder = recorderRef.current;
      if (recorder?.state === "recording") recorder.stop();
      cleanup();
    };
  }, [cleanup]);

  return { state, duration, blob, mediaType, error, start, stop, cancel, reset };
}

