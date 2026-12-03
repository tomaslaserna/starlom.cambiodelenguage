import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const routeUrl = new URL("../src/app/api/supervisor-lab/transcribe/route.ts", import.meta.url);

test("voice transcription is staff authenticated, bounded, in-memory and Spanish", () => {
  const source = readFileSync(routeUrl, "utf8");
  assert.match(source, /requireApiSession\(\)/);
  assert.doesNotMatch(source, /CRM_READ_PERMISSION/);
  assert.match(source, /request\.formData\(\)/);
  assert.match(source, /TIRRA_AUDIO_MAX_BYTES/);
  assert.match(source, /parseBuffer/);
  assert.match(source, /validateAudioForTranscription/);
  assert.match(source, /continuing with validated container/);
  assert.doesNotMatch(source, /No se pudo leer el audio\. Probá grabarlo nuevamente/);
  assert.match(source, /SUPERVISOR_TRANSCRIPTION_MODEL/);
  assert.match(source, /openai\/gpt-4o-mini-transcribe/);
  assert.match(source, /language:\s*"es"/);
  assert.match(source, /transcribe\(/);
  assert.doesNotMatch(source, /writeFile|createWriteStream|storage\.|INSERT\s+INTO/i);
});

test("voice transcription returns an actionable error for missing or empty transcripts", () => {
  const source = readFileSync(routeUrl, "utf8");
  assert.match(source, /instanceof File/);
  assert.match(source, /No se recibió un audio/);
  assert.match(source, /No pudimos entender el audio/);
  assert.match(source, /handleApiError/);
});

