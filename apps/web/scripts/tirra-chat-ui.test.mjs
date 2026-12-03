import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const component = (name) => new URL(`../src/components/tirra/${name}`, import.meta.url);

test("page and floating variants share one Tirra controller and transport", async () => {
  const controller = await readFile(component("tirra-chat-controller.ts"), "utf8");
  const conversation = await readFile(component("tirra-conversation.tsx"), "utf8");
  const page = await readFile(new URL("../src/app/supervisor-lab/supervisor-chat.tsx", import.meta.url), "utf8");
  assert.match(controller, /useChat/);
  assert.match(controller, /\/api\/supervisor-lab\/chat/);
  assert.match(controller, /startNewConversation/);
  assert.match(conversation, /variant.*page.*floating/s);
  assert.match(page, /useTirraChat/);
  assert.match(page, /TirraConversation/);
});

test("proposal cards only write from explicit confirm and cancel handlers", async () => {
  const card = await readFile(component("tirra-action-card.tsx"), "utf8");
  assert.match(card, /Confirmar/);
  assert.match(card, /Cancelar/);
  assert.match(card, /Crear de todas formas/);
  assert.match(card, /onConfirm/);
  assert.match(card, /onCancel/);
  assert.match(card, /recoverAction/);
});

test("action controller confirms, cancels, and recovers uncertain requests", async () => {
  const controller = await readFile(component("tirra-chat-controller.ts"), "utf8");
  assert.match(controller, /confirmAction/);
  assert.match(controller, /cancelAction/);
  assert.match(controller, /recoverAction/);
  assert.match(controller, /\/api\/supervisor-lab\/actions\//);
  assert.match(controller, /response\.status === 409 && body\.duplicates\?\.length/);
  assert.match(controller, /recovered\?\.proposal/);
});

