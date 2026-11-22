from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
import warnings
from pathlib import Path

from cryptography.hazmat.primitives.serialization import pkcs7


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUTPUT = ROOT / "trust" / "cadeia-govbr.p7b"
DEFAULT_META = ROOT / "trust" / "cadeia-govbr.json"
OFFICIAL_PAGE = (
    "https://www.gov.br/governodigital/pt-br/identidade/assinatura-eletronica/"
    "saiba-como-importar-os-certificados-do-gov-br-no-adobe-acrobat-reader"
)
DOWNLOAD_URL = "https://arquivos.ufsc.br/f/011077a80362419997c3/?dl=1"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Baixa o pacote de certificados indicado pela pagina oficial"
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--meta", type=Path, default=DEFAULT_META)
    args = parser.parse_args()

    request = urllib.request.Request(
        DOWNLOAD_URL,
        headers={"User-Agent": "Concordia-PoC/1.0"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        data = response.read()

    with warnings.catch_warnings():
        warnings.filterwarnings(
            "ignore",
            message="PKCS#7 certificates could not be parsed as DER.*",
        )
        certificates = pkcs7.load_der_pkcs7_certificates(data)
    if not certificates:
        raise RuntimeError("O pacote baixado nao contem certificados X.509")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(data)
    metadata = {
        "official_instruction_page": OFFICIAL_PAGE,
        "download_url": DOWNLOAD_URL,
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
        "certificates": [
            {
                "subject": cert.subject.rfc4514_string(),
                "issuer": cert.issuer.rfc4514_string(),
                "serial_number": str(cert.serial_number),
                "self_issued": cert.subject == cert.issuer,
            }
            for cert in certificates
        ],
    }
    args.meta.write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Cadeia: {args.output}")
    print(f"Certificados: {len(certificates)}")
    print(f"SHA-256: {metadata['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
