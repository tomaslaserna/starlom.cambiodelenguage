"use client";

import { useEffect, useMemo, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import type { StarlimSupervisorMessage } from "@/lib/supervisor-lab/agent";
import { compactSupervisorMessages } from "@/lib/supervisor-lab/message-compact";

export type TirraClientProposal = {
  id: string;
  actionType: "calendar_reminder" | "prospect_create";
  status: "pending" | "confirmed" | "cancelled" | "expired" | "failed";
  payload: Record<string, unknown>;
  result: { id: string; href: string; message: string } | null;
  expiresAt: string;
};

export type TirraActionResponse = {
  proposal?: TirraClientProposal;
  result?: { id: string; href: string; message: string };
  duplicates?: Array<{ id: string; name: string; phone: string; email: string }>;
  error?: string;
};

async function actionRequest(id: string, init?: RequestInit): Promise<TirraActionResponse> {
  const response = await fetch(`/api/supervisor-lab/actions/${encodeURIComponent(id)}`, {
    cache: "no-store",
    ...init,
  });
  const body = await response.json() as TirraActionResponse;
  if (!response.ok && response.status !== 409) throw new Error(body.error || "No se pudo procesar la acción");
  return body;
}

export function useTirraChat() {
  const [timedOut, setTimedOut] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const transport = useMemo(() => new DefaultChatTransport<StarlimSupervisorMessage>({
    api: "/api/supervisor-lab/chat",
    prepareSendMessagesRequest: ({ messages }) => ({ body: { messages: compactSupervisorMessages(messages.slice(-30)) } }),
  }), []);
  const { messages, sendMessage, status, error, stop, setMessages } = useChat<StarlimSupervisorMessage>({ transport });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/supervisor-lab/chat", { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { ok?: boolean; messages?: StarlimSupervisorMessage[] };
        if (!response.ok || !body.ok || !Array.isArray(body.messages)) throw new Error("No se pudo recuperar la conversación");
        setMessages(body.messages);
      } catch (error) {
        if (!controller.signal.aborted) setMemoryError(error instanceof Error ? error.message : "No se pudo recuperar la conversación");
      } finally {
        if (!controller.signal.aborted) setLoadingHistory(false);
      }
    })();
    return () => controller.abort();
  }, [setMessages]);

  useEffect(() => {
    if (!busy) return;
    const timeout = window.setTimeout(() => {
      setTimedOut(true);
      void stop();
    }, 75_000);
    return () => window.clearTimeout(timeout);
  }, [busy, stop]);

  function submitText(text: string) {
    const value = text.trim();
    if (!value || busy || loadingHistory) return false;
    setTimedOut(false);
    void sendMessage({ text: value });
    return true;
  }

  async function startNewConversation() {
    if (busy || clearingHistory) return;
    setClearingHistory(true);
    setMemoryError("");
    try {
      const response = await fetch("/api/supervisor-lab/chat", { method: "DELETE" });
      if (!response.ok) throw new Error("No se pudo borrar la conversación anterior");
      setMessages([]);
      setTimedOut(false);
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : "No se pudo borrar la conversación anterior");
    } finally {
      setClearingHistory(false);
    }
  }

  async function recoverAction(id: string) {
    return actionRequest(id);
  }

  async function confirmAction(id: string, confirmDuplicate = false) {
    try {
      return await actionRequest(id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: confirmDuplicate ? "confirm_duplicate" : "confirm" }),
      });
    } catch (error) {
      const recovered = await recoverAction(id).catch(() => null);
      if (recovered?.proposal?.status === "confirmed") return recovered;
      throw error;
    }
  }

  async function cancelAction(id: string) {
    return actionRequest(id, { method: "DELETE" });
  }

  return {
    messages,
    sendMessage,
    status,
    error,
    stop,
    setMessages,
    busy,
    timedOut,
    loadingHistory,
    clearingHistory,
    memoryError,
    submitText,
    startNewConversation,
    confirmAction,
    cancelAction,
    recoverAction,
  };
}

export type TirraChatController = ReturnType<typeof useTirraChat>;

