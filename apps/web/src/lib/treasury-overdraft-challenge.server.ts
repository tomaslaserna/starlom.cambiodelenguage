import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { envValue } from "@/lib/env";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export type TreasuryOverdraftOperation =
  | "outflow"
  | "transfer"
  | "obligation-cost"
  | "obligation-supplier"
  | "obligation-echeq"
  | "obligation-projected"
  | "obligation-salary";

export type TreasuryOverdraftBinding = {
  companyId: number;
  userId: string;
  requestId: string;
  operation: TreasuryOverdraftOperation;
  values: Record<string, string | number>;
};

type TreasuryOverdraftClaims = Omit<TreasuryOverdraftBinding, "values"> & {
  valuesHash: string;
  issuedAt: number;
  expiresAt: number;
};

function secret() {
  const configured = envValue("STARLIM_SESSION_SECRET");
  if (configured) return configured;
  if (process.env.NODE_ENV !== "production") return "starlim-dev-session-secret";
  throw new Error("Missing STARLIM_SESSION_SECRET");
}

function canonicalValues(values: TreasuryOverdraftBinding["values"]) {
  return JSON.stringify(Object.entries(values).sort(([left], [right]) => left.localeCompare(right)));
}

function valuesHash(values: TreasuryOverdraftBinding["values"]) {
  return createHash("sha256").update(canonicalValues(values)).digest("base64url");
}

function signature(payload: string) {
  return createHmac("sha256", secret()).update(`treasury-overdraft:${payload}`).digest("base64url");
}

export function issueTreasuryOverdraftChallenge(binding: TreasuryOverdraftBinding, now = Date.now()) {
  const claims: TreasuryOverdraftClaims = {
    companyId: binding.companyId,
    userId: binding.userId,
    requestId: binding.requestId,
    operation: binding.operation,
    valuesHash: valuesHash(binding.values),
    issuedAt: now,
    expiresAt: now + CHALLENGE_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

export function verifyTreasuryOverdraftChallenge(
  token: string,
  binding: TreasuryOverdraftBinding,
  now = Date.now(),
) {
  const [payload, supplied] = token.split(".");
  if (!payload || !supplied) return false;
  const expected = signature(payload);
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as TreasuryOverdraftClaims;
    return Number.isInteger(claims.companyId)
      && claims.companyId === binding.companyId
      && claims.userId === binding.userId
      && claims.requestId === binding.requestId
      && claims.operation === binding.operation
      && claims.valuesHash === valuesHash(binding.values)
      && Number.isFinite(claims.issuedAt)
      && Number.isFinite(claims.expiresAt)
      && claims.issuedAt <= now + 60_000
      && claims.expiresAt === claims.issuedAt + CHALLENGE_TTL_MS
      && claims.expiresAt >= now;
  } catch {
    return false;
  }
}
