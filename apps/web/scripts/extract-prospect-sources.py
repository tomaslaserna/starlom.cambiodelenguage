from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

from openpyxl import load_workbook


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


def chat_rows(path: Path) -> list[dict[str, object]]:
    with zipfile.ZipFile(path) as archive:
        chat_name = next(name for name in archive.namelist() if name.lower().endswith("chat.txt"))
        text = archive.read(chat_name).decode("utf-8-sig", errors="replace")
    rows: list[dict[str, object]] = []
    for match in re.finditer(r"BEGIN:VCARD\s*(.*?)\s*END:VCARD", text, flags=re.DOTALL | re.IGNORECASE):
        block = match.group(1)
        name_match = re.search(r"^FN:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        phone_match = re.search(r"^(?:item\d+\.)?TEL[^:]*:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        if not name_match:
            continue
        name = clean(name_match.group(1))
        phone = normalize_phone(phone_match.group(1)) if phone_match else ""
        description_match = re.search(r"^X-WA-BIZ-DESCRIPTION:(.+)$", block, flags=re.MULTILINE | re.IGNORECASE)
        description = clean(description_match.group(1)) if description_match else ""
        identity = phone or name
        rows.append({
            "sourceKey": stable_key("whatsapp-ventas-nuevas", identity),
            "name": name,
            "phone": phone,
            "email": "",
            "address": "",
            "locality": "",
            "segment": "Otro",
            "website": "",
            "notes": description,
            "source": "WhatsApp · Ventas nuevas",
            "sourcePayload": {"file": path.name, "vcard": True},
        })
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--xlsx", required=True, type=Path)
    parser.add_argument("--zip", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    records = excel_rows(args.xlsx) + chat_rows(args.zip)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"excel": len(excel_rows(args.xlsx)), "chat": len(chat_rows(args.zip)), "total": len(records)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
