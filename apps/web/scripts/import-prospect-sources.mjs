import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function normalizeText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function normalizePhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("549") && digits.length >= 12) return digits;
  if (digits.startsWith("54")) return digits.startsWith("549") ? digits : `549${digits.slice(2)}`;
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.slice(3, 5) === "15") digits = `${digits.slice(0, 3)}${digits.slice(5)}`;
  else if (digits.length === 12 && digits.slice(4, 6) === "15") digits = `${digits.slice(0, 4)}${digits.slice(6)}`;
  return digits.length === 10 ? `549${digits}` : "";
}

export function dedupeProspectRows(inputRows) {
  const rows = inputRows.map((row) => ({
    ...row,
    name: String(row.name ?? "").trim(),
    phone: normalizePhone(row.phone),
    email: String(row.email ?? "").trim().toLowerCase(),
    address: String(row.address ?? "").trim(),
    locality: String(row.locality ?? "").trim(),
    segment: String(row.segment ?? "").trim(),
    notes: String(row.notes ?? "").trim(),
    sourceKeys: [row.sourceKey],
  })).filter((row) => row.name);
  const parents = rows.map((_, index) => index);
  const find = (index) => parents[index] === index ? index : (parents[index] = find(parents[index]));
  const union = (left, right) => { const a = find(left); const b = find(right); if (a !== b) parents[b] = a; };
  const owners = new Map();
  rows.forEach((row, index) => {
    const name = normalizeText(row.name);
    const address = normalizeText(row.address);
    const locality = normalizeText(row.locality);
    const tokens = [
      row.phone ? `phone:${row.phone}` : "",
      row.email.includes("@") ? `email:${row.email}` : "",
      name && address ? `place:${name}|${address}|${locality}` : "",
    ].filter(Boolean);
    for (const token of tokens) {
      if (owners.has(token)) union(index, owners.get(token));
      else owners.set(token, index);
    }
  });
  const groups = new Map();
  rows.forEach((row, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), row]);
  });
  return [...groups.values()].map((group) => {
    const firstValue = (field) => group.map((row) => row[field]).find((value) => String(value ?? "").trim()) ?? "";
    return {
      sourceKey: group[0].sourceKey,
      sourceKeys: [...new Set(group.flatMap((row) => row.sourceKeys))],
      name: firstValue("name"),
      phone: firstValue("phone"),
      email: firstValue("email"),
      address: firstValue("address"),
      locality: firstValue("locality"),
      segment: firstValue("segment"),
      website: firstValue("website"),
      notes: [...new Set(group.map((row) => row.notes).filter(Boolean))].join("\n"),
      source: [...new Set(group.map((row) => row.source).filter(Boolean))].join(" + "),
      sourcePayload: {
        sourceKeys: [...new Set(group.flatMap((row) => row.sourceKeys))],
        records: group.map((row) => row.sourcePayload ?? {}).filter((value) => Object.keys(value).length),
      },
    };
  });
}

export function summarizeProspectRows(rows) {
  return {
    canonicalRows: rows.length,
    withPhone: rows.filter((row) => row.phone).length,
    withEmail: rows.filter((row) => row.email).length,
    withoutContact: rows.filter((row) => !row.phone && !row.email).length,
    sourceRows: rows.reduce((total, row) => total + row.sourceKeys.length, 0),
  };
}

function sqlPayload(rows) {
  return rows.map((row) => ({
    source_key: row.sourceKey,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    locality: row.locality,
    business_segment: row.segment,
    website: row.website,
    notes: row.notes,
    source: row.source,
    source_payload: row.sourcePayload,
  }));
}

export function buildLeadImportSql(rows, companyId = 1) {
  const json = JSON.stringify(sqlPayload(rows)).replaceAll("$prospect_import$", "");
  return `WITH incoming AS (
  SELECT * FROM jsonb_to_recordset($prospect_import$${json}$prospect_import$::jsonb) AS x(
    source_key text, name text, phone text, email text, address text, locality text,
    business_segment text, website text, notes text, source text, source_payload jsonb
  )
), eligible AS (
  SELECT i.* FROM incoming i
  WHERE NOT EXISTS (
    SELECT 1 FROM public.clients c WHERE c.empresa_id = ${Number(companyId)} AND (
      (i.phone <> '' AND length(regexp_replace(COALESCE(c.phone,''), '\\D', '', 'g')) >= 10
        AND right(regexp_replace(COALESCE(c.phone,''), '\\D', '', 'g'), 10) = right(i.phone, 10))
      OR (i.email <> '' AND lower(BTRIM(COALESCE(c.email,''))) = i.email)
      OR (i.phone = '' AND i.email = '' AND lower(BTRIM(c.display_name)) = lower(BTRIM(i.name))
          AND lower(BTRIM(COALESCE(c.address,''))) = lower(BTRIM(i.address)))
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.crm_leads l WHERE l.empresa_id = ${Number(companyId)} AND l.source_key IS DISTINCT FROM i.source_key AND (
      (i.phone <> '' AND length(regexp_replace(COALESCE(l.phone,''), '\\D', '', 'g')) >= 10
        AND right(regexp_replace(COALESCE(l.phone,''), '\\D', '', 'g'), 10) = right(i.phone, 10))
      OR (i.email <> '' AND lower(BTRIM(COALESCE(l.email,''))) = i.email)
      OR (i.phone = '' AND i.email = '' AND lower(BTRIM(l.name)) = lower(BTRIM(i.name))
          AND lower(BTRIM(COALESCE(l.address,''))) = lower(BTRIM(i.address)))
    )
  )
)
INSERT INTO public.crm_leads
  (empresa_id, assigned_seller, name, phone, email, locality, source, stage, notes, created_by,
   business_segment, address, website, source_key, source_payload)
SELECT ${Number(companyId)}, '', name, phone, email, locality, source, 'nuevo', notes, 'Importación Base prospectos',
       NULLIF(business_segment,''), address, website, source_key, source_payload
  FROM eligible
ON CONFLICT (empresa_id, source_key) WHERE source_key IS NOT NULL AND BTRIM(source_key) <> ''
DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, email = EXCLUDED.email,
              locality = EXCLUDED.locality, source = EXCLUDED.source, notes = EXCLUDED.notes,
              business_segment = EXCLUDED.business_segment, address = EXCLUDED.address,
              website = EXCLUDED.website, source_payload = EXCLUDED.source_payload, updated_at = now()
RETURNING source_key;`;
}

async function main() {
  const input = process.argv[2];
  if (!input) throw new Error("Usage: node import-prospect-sources.mjs <prepared.json> [--sql] [--batch-size 100] [--batch-index 0]");
  let rows = dedupeProspectRows(JSON.parse(await readFile(input, "utf8")));
  const batchSizeFlag = process.argv.indexOf("--batch-size");
  const batchIndexFlag = process.argv.indexOf("--batch-index");
  const batchSize = batchSizeFlag >= 0 ? Number(process.argv[batchSizeFlag + 1]) : 0;
  const batchIndex = batchIndexFlag >= 0 ? Number(process.argv[batchIndexFlag + 1]) : 0;
  if (batchSize > 0) rows = rows.slice(batchIndex * batchSize, (batchIndex + 1) * batchSize);
  if (process.argv.includes("--sql")) process.stdout.write(buildLeadImportSql(rows));
  else process.stdout.write(`${JSON.stringify({ ...summarizeProspectRows(rows), rows }, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
