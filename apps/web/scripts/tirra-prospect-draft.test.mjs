import test from "node:test";
import assert from "node:assert/strict";
import {
  signProspectShortcutDraft,
  verifyProspectShortcutDraft,
  isProspectShortcutDraft,
} from "../src/lib/tirra-prospect-draft.ts";
const p = {
    companyId: 1,
    userId: "a486fbfe-243c-4954-8ae9-6dcd9df89278",
    deviceId: "650631cb-1945-4e62-ac1e-55e80a293cc0",
  },
  id = "379dce16-81fd-4f35-a6b5-d5ba0452f991",
  secret = "test-only-long-enough-secret-for-drafts",
  now = new Date("2026-12-10T18:00:00Z");
test("la confirmación de prospecto queda ligada al dispositivo, propuesta, empresa y vencimiento", () => {
  const token = signProspectShortcutDraft(
    p,
    id,
    "prospect_assign",
    secret,
    now,
  );
  assert.equal(isProspectShortcutDraft(token), true);
  assert.equal(
    verifyProspectShortcutDraft(token, p, secret, now).proposalId,
    id,
  );
  assert.throws(() =>
    verifyProspectShortcutDraft(token, { ...p, deviceId: id }, secret, now),
  );
  assert.throws(() =>
    verifyProspectShortcutDraft(token, { ...p, companyId: 2 }, secret, now),
  );
  assert.throws(() =>
    verifyProspectShortcutDraft(
      token,
      p,
      secret,
      new Date(now.getTime() + 600001),
    ),
  );
  assert.throws(() => verifyProspectShortcutDraft(token + "x", p, secret, now));
  assert.equal(isProspectShortcutDraft(""), false);
});
