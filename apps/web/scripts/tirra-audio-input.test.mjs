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

test("accepts recognizable browser audio containers even when duration metadata is unavailable", () => {
  const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);
  const ogg = Uint8Array.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
  const mp4 = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);

  assert.deepEqual(audio.validateAudioForTranscription({ mediaType: "audio/webm", bytes: webm }), {
    mediaType: "audio/webm", bytes: webm.byteLength,
  });
  assert.doesNotThrow(() => audio.validateAudioForTranscription({ mediaType: "audio/ogg", bytes: ogg }));
  assert.doesNotThrow(() => audio.validateAudioForTranscription({ mediaType: "audio/mp4", bytes: mp4 }));
});

test("rejects mismatched containers and enforces a known duration", () => {
  const randomBytes = Uint8Array.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07]);
  const webm = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);

  assert.throws(
    () => audio.validateAudioForTranscription({ mediaType: "audio/webm", bytes: randomBytes }),
    /contenido del audio/i,
  );
  assert.throws(
    () => audio.validateAudioForTranscription({ mediaType: "audio/webm", bytes: webm, durationSeconds: 91 }),
    /90 segundos/i,
  );
});

