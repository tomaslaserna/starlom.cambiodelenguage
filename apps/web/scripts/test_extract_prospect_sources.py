import importlib.util
import sys
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).with_name("extract-prospect-sources.py")
SPEC = importlib.util.spec_from_file_location("extract_prospect_sources", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class WhatsAppProspectExtractionTests(unittest.TestCase):
    def test_extracts_written_phone_email_and_bulleted_prospects_without_inventing_shared_packets(self):
        chat = """[12/1/26, 10:36:40 PM] Lucas: 60 contactos compartidos
[12/2/26, 8:49:00 AM] Lucas: EL CLUB MANANTIALES
Pedro Saracho
3516510052
[12/2/26, 8:49:01 AM] Lucas: POTENCIALES CLIENTES

* La Place hotel Andres
* Dimatex (casi cerrado, tiene que pedir nomas)
[12/2/26, 8:49:02 AM] Lucas: Andres compras La Place Hotel
3515927280
Compras@laplacehotel.com.ar
[12/2/26, 8:49:04 AM] Lucas: Nhpanorama@nh-hotels.com
[12/2/26, 8:49:05 AM] Lucas: Panicafe
[12/2/26, 8:49:06 AM] Lucas: Hay 2 en cordoba
"""

        result = MODULE.chat_rows_from_text(chat, "chat.txt")
        by_name = {row["name"]: row for row in result.rows}

        self.assertEqual(result.omitted_shared_contacts, 60)
        self.assertEqual(by_name["EL CLUB MANANTIALES"]["phone"], "5493516510052")
        self.assertEqual(by_name["Andres compras La Place Hotel"]["email"], "compras@laplacehotel.com.ar")
        self.assertIn("La Place hotel Andres", by_name)
        self.assertEqual(by_name["Dimatex"]["notes"], "casi cerrado, tiene que pedir nomas")
        self.assertIn("Nhpanorama", by_name)
        self.assertIn("Panicafe", by_name)
        self.assertNotIn("Hay 2 en cordoba", by_name)
        self.assertNotIn("60 contactos compartidos", by_name)

    def test_ignores_system_timestamps_forwarded_links_and_empty_contact_labels(self):
        chat = """[12/1/26, 1:25:14 PM] Tú: Contacto: BEGIN:VCARD
VERSION:3.0
FN:Comercio real
TEL;type=CELL:3515551212
END:VCARD
[12/1/26, 1:25:22 PM] - Tú eliminó a una persona
[12/2/26, 8:49:01 AM] Lucas: POTENCIALES CLIENTES
* Comercio con lista
[12/2/26, 8:49:02 AM] Lucas: [Reenviado] Contacto: BEGIN:VCARD
VERSION:3.0
FN:Otro comercio
TEL;type=CELL:3514441212
END:VCARD
[12/2/26, 8:49:03 AM] Lucas: [Reenviado] https://example.com/formulario
"""

        result = MODULE.chat_rows_from_text(chat, "chat.txt")
        names = {row["name"] for row in result.rows}

        self.assertEqual(names, {"Comercio real", "Comercio con lista", "Otro comercio"})

    def test_prefers_the_whatsapp_business_name_and_keeps_the_contact_person_as_a_note(self):
        chat = """[12/2/26, 8:49:11 AM] Lucas: Contacto: BEGIN:VCARD
VERSION:3.0
FN:Karina
X-WA-BIZ-NAME:Punto de compras Kids
TEL;type=CELL:3512371008
END:VCARD
"""

        result = MODULE.chat_rows_from_text(chat, "chat.txt")

        self.assertEqual(result.rows[0]["name"], "Punto de compras Kids")
        self.assertIn("Karina", result.rows[0]["notes"])

    def test_email_only_messages_use_the_business_part_instead_of_a_conversational_sentence(self):
        chat = """[12/1/26, 2:21:10 PM] Tú: Por el momento no ando con tiempo para una llamada, pero enviame los precios al mail hotelcaseros@solans.com y lo chequeamos
"""

        result = MODULE.chat_rows_from_text(chat, "chat.txt")

        self.assertEqual(result.rows[0]["name"], "Hotelcaseros")
        self.assertEqual(result.rows[0]["email"], "hotelcaseros@solans.com")


if __name__ == "__main__":
    unittest.main()
