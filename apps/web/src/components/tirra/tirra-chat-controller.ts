"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart } from "ai";
import type { StarlimSupervisorMessage } from "@/lib/supervisor-lab/agent";
import { compactSupervisorMessages } from "@/lib/supervisor-lab/message-compact";

export type TirraClientProposal = {
  id: string;
  actionType: "calendar_reminder" | "prospect_create" | "prospect_assign";
  status: "pending" | "confirmed" | "cancelled" | "expired" | "failed";
  payload: Record<string, unknown>;
  result: { id: string; href: string; message: string } | null;
  errorMessage: string;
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
  if (!response.ok && !(response.status === 409 && body.duplicates?.length)) {
    throw new Error(body.error || "No se pudo procesar la acción");
  }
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
  const hasPendingAction = messages.some((message) => message.parts.some((part) => {
    if (!isToolUIPart(part) || part.state !== "output-available") return false;
    const output = part.output;
    if (!output || typeof output !== "object" || !("proposal" in output)) return false;
    const proposal = (output as { proposal?: unknown }).proposal;
    return Boolean(proposal && typeof proposal === "object" && "status" in proposal && proposal.status === "pending");
  }));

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

  const recoverAction = useCallback(async (id: string) => {
    return actionRequest(id);
  }, []);

  const confirmAction = useCallback(async (id: string, confirmDuplicate = false) => {
    try {
      return await actionRequest(id, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: confirmDuplicate ? "confirm_duplicate" : "confirm" }),
      });
    } catch (error) {
      const recovered = await recoverAction(id).catch(() => null);
      if (recovered?.proposal) return recovered;
      throw error;
    }
  }, [recoverAction]);

  const cancelAction = useCallback(async (id: string) => {
    try {
      return await actionRequest(id, { method: "DELETE" });
    } catch (error) {
      const recovered = await recoverAction(id).catch(() => null);
      if (recovered?.proposal) return recovered;
      throw error;
    }
  }, [recoverAction]);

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
    hasPendingAction,
    submitText,
    startNewConversation,
    confirmAction,
    cancelAction,
    recoverAction,
  };
}

export type TirraChatController = ReturnType<typeof useTirraChat>;

