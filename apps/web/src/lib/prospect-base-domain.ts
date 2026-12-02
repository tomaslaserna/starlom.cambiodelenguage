export type ProspectSourceType = "client" | "lead" | "quote" | "storefront" | "external";

export type ProspectCandidateInput = {
  sourceKey: string;
  sourceType: ProspectSourceType;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  locality?: string;
  businessSegment?: string;
  notes?: string;
  lastPurchaseAt?: string | null;
  quoteCount?: number;
  lastQuoteAt?: string | null;
  lastQuoteAmount?: number | null;
  lastQuoteStatus?: string;
  href?: string;
};

export type MergedProspectCandidate = ProspectCandidateInput & {
  sourceKeys: string[];
  sources: ProspectSourceType[];
};

const SOURCE_PRIORITY: Record<ProspectSourceType, number> = {
  client: 0,
  lead: 1,
  quote: 2,
  storefront: 3,
  external: 4,
};

export function normalizeProspectText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeProspectPhone(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("549") && digits.length >= 12) return digits;
  if (digits.startsWith("54")) {
    const national = digits.slice(2);
    return national.startsWith("9") ? `54${national}` : `549${national}`;
  }
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.slice(3, 5) === "15") {
    digits = `${digits.slice(0, 3)}${digits.slice(5)}`;
  } else if (digits.length === 12 && digits.slice(4, 6) === "15") {
    digits = `${digits.slice(0, 4)}${digits.slice(6)}`;
  }
  return digits.length === 10 ? `549${digits}` : "";
}

export function buildProspectSourceKey(source: string, reference: string): string {
  return `${normalizeProspectText(source).replace(/ /g, "-")}:${normalizeProspectText(reference).replace(/ /g, "-")}`;
}

export function isInactiveProspect(lastPurchaseAt: string | null | undefined, todayIso: string): boolean {
  if (!lastPurchaseAt) return true;
  const today = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  const lastPurchase = Date.parse(`${lastPurchaseAt.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(today) || !Number.isFinite(lastPurchase)) return false;
  return Math.floor((today - lastPurchase) / 86_400_000) > 90;
}

function identityTokens(candidate: ProspectCandidateInput): string[] {
  const phone = normalizeProspectPhone(candidate.phone);
  const email = String(candidate.email ?? "").trim().toLocaleLowerCase("es").replace(/\s+/g, "");
  const name = normalizeProspectText(candidate.name);
  const address = normalizeProspectText(candidate.address);
  const locality = normalizeProspectText(candidate.locality);
  return [
    phone ? `phone:${phone}` : "",
    email && email.includes("@") ? `email:${email}` : "",
    name && address ? `place:${name}|${address}|${locality}` : "",
  ].filter(Boolean);
}

export function mergeProspectCandidates(candidates: ProspectCandidateInput[]): MergedProspectCandidate[] {
  const parents = candidates.map((_, index) => index);
  const find = (value: number): number => {
    let current = value;
    while (parents[current] !== current) {
      parents[current] = parents[parents[current]!]!;
      current = parents[current]!;
    }
    return current;
  };
  const union = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parents[b] = a;
  };
  const tokenOwner = new Map<string, number>();
  candidates.forEach((candidate, index) => {
    for (const token of identityTokens(candidate)) {
      const owner = tokenOwner.get(token);
      if (owner === undefined) tokenOwner.set(token, index);
      else union(index, owner);
    }
  });

  const groups = new Map<number, ProspectCandidateInput[]>();
  candidates.forEach((candidate, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), candidate]);
  });

  return [...groups.values()].map((group) => {
    const ordered = [...group].sort((a, b) => SOURCE_PRIORITY[a.sourceType] - SOURCE_PRIORITY[b.sourceType]);
    const primary = ordered[0]!;
    const first = <K extends keyof ProspectCandidateInput>(key: K): ProspectCandidateInput[K] | undefined =>
      ordered.find((candidate) => candidate[key] !== undefined && candidate[key] !== null && String(candidate[key]).trim() !== "")?.[key];
    const phone = ordered.map((candidate) => normalizeProspectPhone(candidate.phone)).find(Boolean) ?? "";
    const email = ordered.map((candidate) => String(candidate.email ?? "").trim().toLowerCase()).find((value) => value.includes("@")) ?? "";
    return {
      ...primary,
      name: String(first("name") ?? primary.name),
      phone,
      email,
      address: String(first("address") ?? ""),
      locality: String(first("locality") ?? ""),
      businessSegment: String(first("businessSegment") ?? ""),
      notes: ordered.map((candidate) => candidate.notes?.trim()).filter(Boolean).join("\n"),
      lastPurchaseAt: (first("lastPurchaseAt") as string | null | undefined) ?? null,
      quoteCount: ordered.reduce((total, candidate) => total + Number(candidate.quoteCount ?? 0), 0),
      lastQuoteAt: (first("lastQuoteAt") as string | null | undefined) ?? null,
      lastQuoteAmount: (first("lastQuoteAmount") as number | null | undefined) ?? null,
      lastQuoteStatus: String(first("lastQuoteStatus") ?? ""),
      href: String(first("href") ?? ""),
      sourceKeys: [...new Set(group.map((candidate) => candidate.sourceKey))],
      sources: [...new Set(group.map((candidate) => candidate.sourceType))],
    };
  });
}
