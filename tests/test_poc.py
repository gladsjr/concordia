from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from pypdf import PdfReader

from poc.gerar_desafio import canonical_json, create_pdf, make_payload
from poc.verificar_assinatura import decode_der_text


class PocTests(unittest.TestCase):
    def test_pdf_contains_one_page_and_challenge(self) -> None:
        payload = make_payload()
        payload_hash = hashlib.sha256(canonical_json(payload)).hexdigest()
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "challenge.pdf"
            create_pdf(path, payload, payload_hash)
            reader = PdfReader(str(path))
            self.assertEqual(1, len(reader.pages))
            text = reader.pages[0].extract_text()
            self.assertIn(payload["challenge_id"], text)
            self.assertIn(payload["challenge"], text)
            self.assertIn(payload_hash, text.replace("\n", ""))

    def test_canonical_json_is_stable(self) -> None:
        first = {"b": 2, "a": "acao"}
        second = {"a": "acao", "b": 2}
        self.assertEqual(canonical_json(first), canonical_json(second))

    def test_decodes_printable_string_inside_explicit_wrapper(self) -> None:
        value = b"0101199012345678901"
        printable = bytes([0x13, len(value)]) + value
        wrapped = bytes([0xA0, len(printable)]) + printable
        self.assertEqual(value.decode("ascii"), decode_der_text(wrapped))


if __name__ == "__main__":
    unittest.main()

