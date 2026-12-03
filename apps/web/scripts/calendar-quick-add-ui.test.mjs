import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const componentUrl = new URL("../src/components/calendar-quick-add.tsx", import.meta.url);
const modulePageUrl = new URL("../src/components/module-page.tsx", import.meta.url);
const mobileUrl = new URL("../src/components/seller-mobile-navigation.tsx", import.meta.url);

test("global calendar capture has one shared desktop drawer and a mobile entry point", () => {
  const component = readFileSync(componentUrl, "utf8");
  const shell = readFileSync(modulePageUrl, "utf8");
  const mobile = readFileSync(mobileUrl, "utf8");
  assert.match(shell, /<CalendarQuickAdd/);
  assert.match(component, />\+ Agendar</);
  assert.match(mobile, /Agendar/);
  assert.match(component, /starlim:calendar-open/);
  assert.match(mobile, /starlim:calendar-open/);
});

test("desktop drawer escapes the sticky blurred header containing block", () => {
  const component = readFileSync(componentUrl, "utf8");
  assert.match(component, /createPortal/);
  assert.match(component, /document\.body/);
});

test("capture is parse-first, autofocuses and only saves after explicit confirmation", () => {
  const source = readFileSync(componentUrl, "utf8");
  assert.match(source, /autoFocus/);
  assert.match(source, /\/api\/calendar\/capture/);
  assert.match(source, /\/api\/calendar\/activities/);
  assert.match(source, /state === "capture"/);
  assert.match(source, /state === "proposal"/);
  assert.match(source, /"Guardar"/);
  assert.match(source, /disabled=.*blocking|disabled=.*canSave/);
});

test("proposal visibly confirms schedule, assignee and relation while advanced fields stay collapsed", () => {
  const source = readFileSync(componentUrl, "utf8");
  for (const label of ["Fecha y hora", "Responsable", "Relacionar con", "Más opciones"]) {
    assert.match(source, new RegExp(label));
  }
  assert.match(source, /<details/);
  assert.match(source, /Prioridad/);
  assert.match(source, /Recurrencia/);
  assert.match(source, /Avisar/);
  assert.match(source, /Nota de cierre/);
  assert.match(source, /aria-live/);
});

test("ambiguous choices stay selectable and keyboard shortcut avoids command-k", () => {
  const source = readFileSync(componentUrl, "utf8");
  assert.match(source, /assigneeCandidates\.map/);
  assert.match(source, /entityCandidates\.map/);
  assert.match(source, /shiftKey/);
  assert.match(source, /key\.toLowerCase\(\) === "a"/);
  assert.doesNotMatch(source, /key\.toLowerCase\(\) === "k"/);
});
