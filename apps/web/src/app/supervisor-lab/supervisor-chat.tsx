"use client";

import { TirraConversation } from "@/components/tirra/tirra-conversation";
import { useTirraChat } from "@/components/tirra/tirra-chat-controller";

export function SupervisorChat() {
  const controller = useTirraChat();
  return <TirraConversation controller={controller} variant="page" />;
}
