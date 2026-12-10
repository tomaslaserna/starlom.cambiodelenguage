"use client";

import { useEffect, useRef } from "react";

type VisibilityAwarePollingOptions = {
  enabled?: boolean;
  intervalMs: number;
  runImmediately?: boolean;
  refreshOnFocus?: boolean;
  refreshOnVisible?: boolean;
  slowAfterMs?: number;
  slowIntervalMs?: number;
};

export function useVisibilityAwarePolling(
  callback: () => void | Promise<void>,
  {
    enabled = true,
    intervalMs,
    runImmediately = true,
    refreshOnFocus = false,
    refreshOnVisible = false,
    slowAfterMs,
    slowIntervalMs,
  }: VisibilityAwarePollingOptions,
) {
  const callbackRef = useRef(callback);

  useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled) return;

    let active = true;
    let running = false;
    let timer: number | null = null;
    const startedAt = Date.now();

    const clearTimer = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };

    const nextDelay = () =>
      slowAfterMs !== undefined &&
      slowIntervalMs !== undefined &&
      Date.now() - startedAt >= slowAfterMs
        ? slowIntervalMs
        : intervalMs;

    let nextRunAt = runImmediately ? startedAt : startedAt + nextDelay();

    const schedule = () => {
      clearTimer();
      if (!active || document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => void run(), Math.max(0, nextRunAt - Date.now()));
    };

    const run = async () => {
      if (!active || running || document.visibilityState !== "visible") return;
      running = true;
      try {
        await callbackRef.current();
      } finally {
        running = false;
        nextRunAt = Date.now() + nextDelay();
        schedule();
      }
    };

    const onVisibilityChange = () => {
      clearTimer();
      if (document.visibilityState !== "visible" || running) return;
      if (refreshOnVisible) void run();
      else if (Date.now() < nextRunAt) schedule();
      else void run();
    };

    const onFocus = () => {
      if (document.visibilityState !== "visible" || running) return;
      if (Date.now() < nextRunAt) schedule();
      else void run();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (refreshOnFocus) window.addEventListener("focus", onFocus);
    if (runImmediately) void run();
    else schedule();

    return () => {
      active = false;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (refreshOnFocus) window.removeEventListener("focus", onFocus);
    };
  }, [enabled, intervalMs, runImmediately, refreshOnFocus, refreshOnVisible, slowAfterMs, slowIntervalMs]);
}
