import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);

const component = (name) => new URL(`../src/components/tirra/${name}`, import.meta.url);

function loadActionCard() {
  const compiled = ts.transpileModule(readFileSync(component("tirra-action-card.tsx"), "utf8"), {
    compilerOptions: { esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const aliases = {
    "next/link": ({ children, ...props }) => React.createElement("a", props, children),
    "@/components/ui": { Button: ({ children, ...props }) => React.createElement("button", props, children) },
    "@/components/tirra/tirra-chat-controller": {},
  };
  Function("require", "module", "exports", compiled)((name) => aliases[name] ?? require(name), compiledModule, compiledModule.exports);
  return compiledModule.exports.TirraActionCard;
}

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

test("a failed proposal explains the real execution error instead of saying it disappeared", () => {
  const TirraActionCard = loadActionCard();
  const html = renderToStaticMarkup(React.createElement(TirraActionCard, {
    proposal: {
      id: "proposal-1",
      actionType: "calendar_reminder",
      status: "failed",
      payload: { title: "Contactar a Florencia", deadline: "2026-12-07T13:00:00.000Z" },
      result: null,
      errorMessage: "El responsable seleccionado ya no está activo en esta empresa",
      expiresAt: "2026-12-04T23:00:00.000Z",
    },
    controller: { recoverAction: async () => ({}) },
  }));

  assert.match(html, /El responsable seleccionado ya no está activo en esta empresa/);
  assert.doesNotMatch(html, /La propuesta ya no está disponible/);
});

