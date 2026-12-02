from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from dataclasses import dataclass
from pathlib import Path

from openpyxl import load_workbook


@dataclass
class ChatParseResult:
    rows: list[dict[str, object]]
    omitted_shared_contacts: int


def clean(value: object) -> str:
    return " ".join(str(value or "").replace("\xa0", " ").split()).strip()


def stable_key(prefix: str, *parts: str) -> str:
    identity = "|".join(clean(part).casefold() for part in parts)
    return f"{prefix}:{hashlib.sha256(identity.encode('utf-8')).hexdigest()[:24]}"


def normalize_phone(value: object) -> str:
    digits = re.sub(r"\D", "", clean(value))
    if digits.startswith("00"):
        digits = digits[2:]
    if digits.startswith("549") and len(digits) >= 12:
        return digits
    if digits.startswith("54"):
        return f"549{digits[2:]}"
    if digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 12 and digits[3:5] == "15":
        digits = digits[:3] + digits[5:]
    elif len(digits) == 12 and digits[4:6] == "15":
        digits = digits[:4] + digits[6:]
    return f"549{digits}" if len(digits) == 10 else ""


def segment_for_sheet(title: str) -> str:
    folded = title.casefold()
    if "restaurante" in folded:
        return "Restaurante"
    if "salon" in folded:
        return "Salón de eventos"
    if "carnicer" in folded:
        return "Carnicería"
    if "estacion" in folded:
        return "Comercio"
    return "Otro"


def excel_rows(path: Path) -> list[dict[str, object]]:
    workbook = load_workbook(path, read_only=True, data_only=False)
    rows: list[dict[str, object]] = []
    for sheet in workbook.worksheets:
        segment = segment_for_sheet(sheet.title)
        for row_number, values in enumerate(sheet.iter_rows(min_row=9, values_only=True), start=9):
            name = clean(values[1] if len(values) > 1 else "")
            if not name:
                continue
            phone = normalize_phone(values[2] if len(values) > 2 else "")
            address = clean(values[3] if len(values) > 3 else "")
            locality = clean(values[6] if len(values) > 6 else "")
            website = clean(values[7] if len(values) > 7 else "")
            raw_email = clean(values[8] if len(values) > 8 else "").lower()
            email = raw_email if re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", raw_email) else ""
            public_source = clean(values[11] if len(values) > 11 else "")
            observations = clean(values[12] if len(values) > 12 else "")
            notes = "\n".join(part for part in [observations, f"Fuente pública: {public_source}" if public_source else ""] if part)
            identity = phone or email or f"{name}|{address}|{locality}"
            rows.append({
                "sourceKey": stable_key("excel-cordoba", sheet.title, identity),
                "name": name,
                "phone": phone,
                "email": email,
                "address": address,
                "locality": locality,
                "segment": segment,
                "website": website if website.startswith(("http://", "https://")) else "",
                "notes": notes,
                "source": f"Excel Prospectos Córdoba · {sheet.title}",
                "sourcePayload": {"file": path.name, "sheet": sheet.title, "row": row_number, "originalRubro": sheet.title},
            })
    return rows


def chat_prospect(name: str, phone: str = "", email: str = "", notes: str = "", source_file: str = "chat.txt") -> dict[str, object]:
    identity = phone or email or name
    return {
        "sourceKey": stable_key("whatsapp-ventas-nuevas", identity),
        "name": clean(name),
        "phone": normalize_phone(phone),
        "email": clean(email).lower(),
        "address": "",
        "locality": "",
        "segment": "Otro",
        "website": "",
        "notes": clean(notes),
        "source": "WhatsApp · Ventas nuevas",
        "sourcePayload": {"file": source_file, "chatMessage": True},
    }


def chat_rows_from_text(text: str, source_file: str = "chat.txt") -> ChatParseResult:
    rows: list[dict[str, object]] = []
    for match in re.finditer(r"BEGIN:VCARD\s*(.*?)\s*END:VCARD", text, flags=re.DOTALL | re.IGNORECASE):
        block = match.group(1)
        name_match = re.search(r"^FN:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        business_match = re.search(r"^X-WA-BIZ-NAME:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        phone_match = re.search(r"^(?:item\d+\.)?TEL[^:]*:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        if not name_match:
            continue
        contact_name = clean(name_match.group(1))
        name = clean(business_match.group(1)) if business_match else contact_name
        phone = normalize_phone(phone_match.group(1)) if phone_match else ""
        description_match = re.search(r"^X-WA-BIZ-DESCRIPTION:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        description = clean(description_match.group(1)) if description_match else ""
        if business_match and contact_name.casefold() != name.casefold():
            description = " · ".join(part for part in [f"Contacto: {contact_name}", description] if part)
        row = chat_prospect(name, phone=phone, notes=description, source_file=source_file)
        row["sourcePayload"] = {"file": source_file, "vcard": True}
        rows.append(row)

    omitted = sum(int(value) for value in re.findall(r"\b(\d+)\s+contactos?\s+compartidos\b", text, flags=re.IGNORECASE))
    message_pattern = re.compile(
        r"^\[([^\]]+)\]\s+([^:\n]+):\s?(.*?)(?=^\[[^\]]+\]\s+[^:\n]+:|\Z)",
        flags=re.MULTILINE | re.DOTALL,
    )
    batch_minutes: set[str] = set()
    messages = list(message_pattern.finditer(text))
    for message in messages:
        timestamp, _sender, original_body = message.groups()
        body = re.sub(r"BEGIN:VCARD.*?END:VCARD", "", original_body, flags=re.DOTALL | re.IGNORECASE).strip()
        if not body:
            continue
        minute = re.sub(r":\d{2}\s+([AP]M)$", r" \1", timestamp)
        if re.search(r"\bPOTENCIALES CLIENTES\b", body, flags=re.IGNORECASE):
            batch_minutes.add(minute)
            for bullet in re.findall(r"^\s*[*-]\s+(.+)$", body, flags=re.MULTILINE):
                item = clean(bullet)
                note_match = re.fullmatch(r"(.+?)\s*\((.+)\)", item)
                name = clean(note_match.group(1) if note_match else item)
                notes = clean(note_match.group(2) if note_match else "")
                if name:
                    rows.append(chat_prospect(name, notes=notes, source_file=source_file))

        emails = [value.lower() for value in re.findall(r"[^\s@]+@[^\s@]+\.[^\s@]+", body)]
        body_lines = [clean(line) for line in body.splitlines() if clean(line)]
        phone_entries: list[tuple[str, str]] = []
        for line in body_lines:
            if line.startswith("[") and re.match(r"^\[[^\]]+\]\s+-", line):
                continue
            phone = normalize_phone(line)
            if phone:
                phone_entries.append((phone, line))
        text_lines: list[str] = []
        for line in body_lines:
            if line.startswith("[") and re.match(r"^\[[^\]]+\]\s+-", line):
                continue
            if re.match(r"^\s*[*-]\s+", line):
                continue
            without_phone = re.sub(r"(?<!\d)(?:\+?54\s?9?\s?)?(?:0?\d{2,4})[\s()\-]*(?:15[\s()\-]*)?\d{3,4}[\s\-]*\d{3,4}(?!\d)", "", line).strip(" :-")
            without_email = re.sub(r"[^\s@]+@[^\s@]+\.[^\s@]+", "", without_phone).strip(" :-")
            without_forward = re.sub(r"^\[Reenviado\]\s*", "", without_email, flags=re.IGNORECASE)
            without_media = re.sub(r"<[^>]+>", "", without_forward).strip(" :-")
            if without_media and not re.match(r"^(POTENCIALES CLIENTES|Nro\.? del dueño|Contacto|\d+ contactos? compartidos)$", without_media, flags=re.IGNORECASE):
                text_lines.append(without_media)
        if phone_entries:
            name = text_lines[0] if text_lines else f"Prospecto {phone_entries[0][0][-4:]}"
            notes = " · ".join(text_lines[1:])
            for phone, _line in phone_entries:
                rows.append(chat_prospect(name, phone=phone, email=emails[0] if emails else "", notes=notes, source_file=source_file))
            continue
        if emails:
            non_email_lines = [line for line in text_lines if "@" not in line]
            email_name = re.sub(r"[^a-zA-Z0-9]+", " ", emails[0].split("@", 1)[0]).strip().title()
            use_message_name = bool(non_email_lines and len(non_email_lines[0]) <= 60)
            name = non_email_lines[0] if use_message_name else email_name
            notes = " · ".join(non_email_lines[1:] if use_message_name else non_email_lines)
            rows.append(chat_prospect(name, email=emails[0], notes=notes, source_file=source_file))
            continue
        if minute in batch_minutes and len(text_lines) == 1:
            name = text_lines[0]
            if not re.match(r"^(Hay\b|Ya\b|Llega\b|P[oó]nganse\b|OZ+$)", name, flags=re.IGNORECASE) and not name.startswith(("http://", "https://")):
                rows.append(chat_prospect(name, source_file=source_file))

    unique_rows: dict[str, dict[str, object]] = {}
    for row in rows:
        if row["name"]:
            unique_rows.setdefault(str(row["sourceKey"]), row)
    return ChatParseResult(rows=list(unique_rows.values()), omitted_shared_contacts=omitted)


def chat_result(path: Path) -> ChatParseResult:
    with zipfile.ZipFile(path) as archive:
        chat_name = next(name for name in archive.namelist() if name.lower().endswith("chat.txt"))
        text = archive.read(chat_name).decode("utf-8-sig", errors="replace")
    return chat_rows_from_text(text, Path(chat_name).name)


def chat_rows(path: Path) -> list[dict[str, object]]:
    return chat_result(path).rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--xlsx", required=True, type=Path)
    parser.add_argument("--zip", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    excel_records = excel_rows(args.xlsx)
    extracted_chat = chat_result(args.zip)
    records = excel_records + extracted_chat.rows
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "excel": len(excel_records),
        "chat": len(extracted_chat.rows),
        "omittedSharedContacts": extracted_chat.omitted_shared_contacts,
        "total": len(records),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
