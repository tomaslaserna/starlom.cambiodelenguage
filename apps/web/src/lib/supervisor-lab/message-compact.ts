import type { UIMessage } from "ai";

export const SUPERVISOR_CHAT_CONTEXT_MAX_MESSAGES = 12;
export const SUPERVISOR_CHAT_MESSAGE_MAX_CHARACTERS = 2_500;
const STORED_ANSWER_MAX_CHARACTERS = 16_000;

function boundedText(message: UIMessage, limit: number) {
  const text = messageText(message);
  if (text.length <= limit || message.role !== "assistant") return text.slice(0, limit);
  const marker = "\n[… respuesta recortada por extensión …]";
  return text.slice(0, limit - marker.length) + marker;
}

function messageText(message: UIMessage) {
  const textParts: string[] = [];
  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim()) textParts.push(part.text.trim());
  }
  return textParts.join("\n\n");
}

function safeActionPart(part: UIMessage["parts"][number]) {
  if (!(part.type === "tool-proposeReminder" || part.type === "tool-proposeProspect" || part.type === "tool-proposeProspectAssignment")) return null;
  const candidate = part as unknown as { toolCallId?: unknown; state?: unknown; output?: unknown };
  if (candidate.state !== "output-available" || typeof candidate.toolCallId !== "string") return null;
  if (!candidate.output || typeof candidate.output !== "object" || !("proposal" in candidate.output)) return null;
  const proposal = (candidate.output as { proposal?: unknown }).proposal;
  if (!proposal || typeof proposal !== "object") return null;
  const value = proposal as Record<string, unknown>;
  if (typeof value.id !== "string" || !["calendar_reminder", "prospect_create", "prospect_assign"].includes(String(value.actionType))) return null;
  if (!value.payload || typeof value.payload !== "object" || typeof value.expiresAt !== "string") return null;
  return {
    type: part.type,
    toolCallId: candidate.toolCallId,
    state: "output-available",
    input: {},
    output: {
      proposal: {
        id: value.id,
        actionType: value.actionType,
        status: value.status,
        payload: value.payload,
        result: value.result ?? null,
        expiresAt: value.expiresAt,
      },
    },
  };
}

/**
 * Conserva solamente el contexto que el modelo necesita para continuar la charla.
 * Los mensajes del proveedor pueden contener firmas de razonamiento y resultados de
 * herramientas muy grandes; nunca deben volver al navegador ni a la siguiente petición.
 */
export function compactSupervisorMessages<T extends UIMessage>(
  messages: readonly T[],
  maxMessages = SUPERVISOR_CHAT_CONTEXT_MAX_MESSAGES,
): T[] {
  return messages
    .slice(-maxMessages)
    .map((message) => {
      const text = boundedText(message, SUPERVISOR_CHAT_MESSAGE_MAX_CHARACTERS);
      if (!text) return null;
      return {
        id: message.id,
        role: message.role,
        parts: [{ type: "text", text }],
      } as T;
    })
    .filter((message): message is T => message !== null);
}

export function compactSupervisorMemoryMessages<T extends UIMessage>(
  messages: readonly T[],
  maxMessages = SUPERVISOR_CHAT_CONTEXT_MAX_MESSAGES,
): T[] {
  return messages
    .slice(-maxMessages)
    .map((message) => {
      const text = boundedText(message, message.role === "assistant" ? STORED_ANSWER_MAX_CHARACTERS : SUPERVISOR_CHAT_MESSAGE_MAX_CHARACTERS);
      const parts: unknown[] = text ? [{ type: "text", text }] : [];
      for (const part of message.parts) {
        const action = safeActionPart(part);
        if (action) parts.push(action);
      }
      if (!parts.length) return null;
      return { id: message.id, role: message.role, parts } as T;
    })
    .filter((message): message is T => message !== null);
}
