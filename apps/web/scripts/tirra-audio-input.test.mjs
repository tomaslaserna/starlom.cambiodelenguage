import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function loadTypeScriptModule(relativePath) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const audio = loadTypeScriptModule("../src/lib/supervisor-lab/audio-input.ts");

test("normalizes Chrome and Safari recorder media types", () => {
  assert.equal(audio.normalizeAudioMediaType("audio/webm;codecs=opus"), "audio/webm");
  assert.equal(audio.normalizeAudioMediaType("audio/ogg; codecs=opus"), "audio/ogg");
  assert.equal(audio.normalizeAudioMediaType("audio/mp4;codecs=mp4a.40.2"), "audio/mp4");
  assert.equal(audio.normalizeAudioMediaType("video/mp4"), "audio/mp4");
  assert.equal(audio.normalizeAudioMediaType("audio/wav"), null);
});

test("accepts exact voice limits and rejects empty, large, long or unknown audio", () => {
  assert.deepEqual(audio.validateAudioMetadata({ mediaType: "audio/webm", bytes: 12 * 1024 * 1024, durationSeconds: 90 }), {
    mediaType: "audio/webm", bytes: 12 * 1024 * 1024, durationSeconds: 90,
  });
  assert.throws(() => audio.validateAudioMetadata({ mediaType: "audio/webm", bytes: 0, durationSeconds: 1 }), /vacío/i);
  assert.throws(() => audio.validateAudioMetadata({ mediaType: "audio/webm", bytes: 12 * 1024 * 1024 + 1, durationSeconds: 1 }), /12 MB/i);
  assert.throws(() => audio.validateAudioMetadata({ mediaType: "audio/webm", bytes: 100, durationSeconds: 90.01 }), /90 segundos/i);
  assert.throws(() => audio.validateAudioMetadata({ mediaType: "audio/wav", bytes: 100, durationSeconds: 1 }), /formato/i);
});

