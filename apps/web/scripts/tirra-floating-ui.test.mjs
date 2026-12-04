import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import postcss from "postcss";

const component = (name) => new URL(`../src/components/tirra/${name}`, import.meta.url);

test("opening the floating assistant locks every document scroll root and restores it on close", async () => {
  const { lockTirraBackgroundScroll } = await import("../src/components/tirra/tirra-scroll-lock.ts");
  const classes = new Set(["existing"]);
  const documentLike = {
    documentElement: {
      classList: {
        add: (name) => classes.add(name),
        contains: (name) => classes.has(name),
        remove: (name) => classes.delete(name),
      },
      style: { overflow: "auto", overscrollBehavior: "contain" },
    },
    body: { style: { overflow: "scroll", overscrollBehavior: "auto" } },
  };

  const unlock = lockTirraBackgroundScroll(documentLike);

  assert.equal(documentLike.documentElement.style.overflow, "hidden");
  assert.equal(documentLike.documentElement.style.overscrollBehavior, "none");
  assert.equal(documentLike.body.style.overflow, "hidden");
  assert.equal(documentLike.body.style.overscrollBehavior, "none");
  assert.equal(classes.has("tirra-dialog-open"), true);

  unlock();

  assert.deepEqual(documentLike.documentElement.style, { overflow: "auto", overscrollBehavior: "contain" });
  assert.deepEqual(documentLike.body.style, { overflow: "scroll", overscrollBehavior: "auto" });
  assert.equal(classes.has("tirra-dialog-open"), false);
  assert.equal(classes.has("existing"), true);
});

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

test("mobile form controls stay at 16px so iOS does not zoom and crop the assistant", async () => {
  const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const root = postcss.parse(css);
  let protectedControls = false;

  root.walkAtRules("media", (media) => {
    if (!/max-width:\s*639px/.test(media.params)) return;
    media.walkRules((rule) => {
      const selectors = rule.selectors ?? [];
      const coversControls = ["input", "select", "textarea"].every((control) =>
        selectors.some((selector) => selector.includes(control)),
      );
      const fontSize = rule.nodes?.find((node) => node.type === "decl" && node.prop === "font-size")?.value;
      if (coversControls && (fontSize === "16px" || fontSize === "1rem")) protectedControls = true;
    });
  });

  assert.equal(protectedControls, true);
});

