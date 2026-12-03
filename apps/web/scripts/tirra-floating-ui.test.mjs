import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const component = (name) => new URL(`../src/components/tirra/${name}`, import.meta.url);

test("ModulePage mounts one internal floating Tirra launcher", async () => {
  const shell = await readFile(new URL("../src/components/module-page.tsx", import.meta.url), "utf8");
  assert.equal((shell.match(/<TirraFloatingAssistant/g) ?? []).length, 1);
  assert.match(shell, /active !== "supervisor-lab"/);
});

test("floating assistant is a portaled responsive accessible dialog", async () => {
  const source = await readFile(component("tirra-floating-assistant.tsx"), "utf8");
  assert.match(source, /createPortal/);
  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /event\.key === "Escape"/);
  assert.match(source, /focus\(\)/);
  assert.match(source, /event\.key !== "Tab"/);
  assert.match(source, /safe-area-inset-bottom/);
  assert.match(source, /motion-reduce:transition-none/);
  assert.match(source, /min-h-11|min-w-11/);
  assert.match(source, /variant="floating"/);
  assert.match(source, /Descartar y cerrar/);
  assert.match(source, /hasPendingAction/);
});

test("composer keeps text available and reviews editable transcripts before sending", async () => {
  const source = await readFile(component("tirra-composer.tsx"), "utf8");
  assert.match(source, /\/api\/supervisor-lab\/transcribe/);
  assert.match(source, /Textarea/);
  assert.match(source, /Transcripción lista/);
  assert.match(source, /submitText/);
  assert.match(source, /aria-live="polite"/);
});

