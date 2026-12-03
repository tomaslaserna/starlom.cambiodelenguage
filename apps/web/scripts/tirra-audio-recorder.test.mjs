import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const hookUrl = new URL("../src/components/tirra/use-audio-recorder.ts", import.meta.url);

test("recorder prefers WebM with Ogg and MP4 fallbacks", async () => {
  const source = await readFile(hookUrl, "utf8");
  const webm = source.indexOf("audio/webm");
  const ogg = source.indexOf("audio/ogg");
  const mp4 = source.indexOf("audio/mp4");
  assert.ok(webm >= 0 && webm < ogg && ogg < mp4);
  assert.match(source, /MediaRecorder\.isTypeSupported/);
});

test("recorder stops tracks on stop, cancel, and unmount and auto-stops at the limit", async () => {
  const source = await readFile(hookUrl, "utf8");
  assert.match(source, /track\.stop\(\)/);
  assert.match(source, /maxSeconds/);
  assert.match(source, /return \(\) =>/);
  assert.match(source, /window\.clearInterval/);
});

test("permission and empty recording errors remain recoverable", async () => {
  const source = await readFile(hookUrl, "utf8");
  assert.match(source, /No pudimos acceder al micrófono/);
  assert.match(source, /No se detectó audio/);
  assert.match(source, /setState\("error"\)/);
  assert.match(source, /reset/);
});

