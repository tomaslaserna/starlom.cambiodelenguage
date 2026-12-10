import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { CaptureError } from "./tirra-capture-domain.ts";
import type { ShortcutPrincipal } from "./tirra-shortcuts-core.ts";
const schema = z
  .object({
    version: z.literal(2),
    kind: z.literal("prospect"),
    proposalId: z.string().uuid(),
    actionType: z.enum(["prospect_assign", "prospect_create"]),
    userId: z.string().uuid(),
    companyId: z.number().int().positive(),
    deviceId: z.string().uuid(),
    expiresAt: z.number().int(),
  })
  .strict();
function sign(payload: string, key: string) {
  if (key.length < 24) throw new Error("Signing secret unavailable");
  return createHmac("sha256", key)
    .update("starlim-shortcut-prospect-v2:" + payload)
    .digest("base64url");
}
export function isProspectShortcutDraft(value: string) {
  try {
    return (
      value.length < 20000 &&
      JSON.parse(Buffer.from(value.split(".")[0], "base64url").toString("utf8"))
        .version === 2
    );
  } catch {
    return false;
  }
}
export function signProspectShortcutDraft(
  p: ShortcutPrincipal,
  proposalId: string,
  actionType: "prospect_assign" | "prospect_create",
  secret: string,
  now = new Date(),
) {
  const value = schema.parse({
    version: 2,
    kind: "prospect",
    proposalId,
    actionType,
    userId: p.userId,
    companyId: p.companyId,
    deviceId: p.deviceId,
    expiresAt: Math.floor(now.getTime() / 1000) + 600,
  });
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return payload + "." + sign(payload, secret);
}
export function verifyProspectShortcutDraft(
  token: string,
  p: ShortcutPrincipal,
  secret: string,
  now = new Date(),
) {
  try {
    if (
      token.length > 20000 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)
    )
      throw Error("format");
    const [payload, sig] = token.split("."),
      a = Buffer.from(sig),
      b = Buffer.from(sign(payload, secret));
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw Error("signature");
    const v = schema.parse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    if (
      v.userId !== p.userId ||
      v.deviceId !== p.deviceId ||
      v.companyId !== p.companyId ||
      v.expiresAt <= Math.floor(now.getTime() / 1000)
    )
      throw Error("binding");
    return v;
  } catch {
    throw new CaptureError(
      400,
      "La propuesta de prospecto cambió, venció o pertenece a otra vinculación. Preparala nuevamente.",
    );
  }
}
