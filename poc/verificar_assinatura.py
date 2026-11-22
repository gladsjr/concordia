from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import warnings
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any

from asn1crypto import x509 as asn1_x509
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import dsa, ec, ed25519, ed448, padding, rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509.oid import ExtensionOID, NameOID
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext
from pypdf import PdfReader


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SIGNED = ROOT / "input" / "concordia-desafio-govbr-assinado.pdf"
DEFAULT_STATE = ROOT / "output" / "poc" / "challenge.json"
DEFAULT_TRUST = ROOT / "trust" / "cadeia-govbr.p7b"
DEFAULT_REPORT = ROOT / "output" / "poc" / "relatorio-validacao.json"
CPF_OID = "2.16.76.1.3.1"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def decode_der_text(value: bytes) -> str | None:
    """Decodifica os tipos DER simples usados em OtherName, incluindo wrappers."""
    current = value
    for _ in range(5):
        if len(current) < 2:
            return None
        tag = current[0]
        first_len = current[1]
        if first_len & 0x80:
            size_len = first_len & 0x7F
            if size_len == 0 or len(current) < 2 + size_len:
                return None
            size = int.from_bytes(current[2 : 2 + size_len], "big")
            start = 2 + size_len
        else:
            size = first_len
            start = 2
        end = start + size
        if end > len(current):
            return None
        content = current[start:end]
        if tag in (0x0C, 0x13, 0x16):
            encoding = "utf-8" if tag == 0x0C else "ascii"
            return content.decode(encoding, errors="strict")
        if tag in (0x04, 0xA0):
            current = content
            continue
        return None
    return None


def cpf_from_certificate(cert: x509.Certificate) -> dict[str, str] | None:
    try:
        san = cert.extensions.get_extension_for_oid(
            ExtensionOID.SUBJECT_ALTERNATIVE_NAME
        ).value
    except x509.ExtensionNotFound:
        return None

    for item in san:
        if isinstance(item, x509.OtherName) and item.type_id.dotted_string == CPF_OID:
            decoded = decode_der_text(item.value)
            if not decoded:
                return {"raw": item.value.hex(), "error": "conteudo DER nao reconhecido"}
            digits = re.sub(r"\D", "", decoded)
            if len(digits) < 19:
                return {"raw": decoded, "error": "conteudo menor que 19 digitos"}
            return {
                "birth_date_ddmmyyyy": digits[:8],
                "cpf": digits[8:19],
                "raw_length": str(len(decoded)),
            }
    return None


def mask_cpf(cpf: str | None) -> str | None:
    if not cpf or len(cpf) != 11:
        return None
    return f"***.{cpf[3:6]}.{cpf[6:9]}-**"


def verify_self_signature(cert: x509.Certificate) -> bool:
    if cert.subject != cert.issuer:
        return False
    key = cert.public_key()
    try:
        if isinstance(key, rsa.RSAPublicKey):
            key.verify(
                cert.signature,
                cert.tbs_certificate_bytes,
                padding.PKCS1v15(),
                cert.signature_hash_algorithm,
            )
        elif isinstance(key, ec.EllipticCurvePublicKey):
            key.verify(
                cert.signature,
                cert.tbs_certificate_bytes,
                ec.ECDSA(cert.signature_hash_algorithm),
            )
        elif isinstance(key, dsa.DSAPublicKey):
            key.verify(
                cert.signature,
                cert.tbs_certificate_bytes,
                cert.signature_hash_algorithm,
            )
        elif isinstance(key, (ed25519.Ed25519PublicKey, ed448.Ed448PublicKey)):
            key.verify(cert.signature, cert.tbs_certificate_bytes)
        else:
            return False
    except Exception:
        return False
    return True


def load_trust(path: Path) -> tuple[list[asn1_x509.Certificate], list[asn1_x509.Certificate], list[dict]]:
    with warnings.catch_warnings():
        warnings.filterwarnings(
            "ignore",
            message="PKCS#7 certificates could not be parsed as DER.*",
        )
        certs = pkcs7.load_der_pkcs7_certificates(path.read_bytes())
    roots: list[asn1_x509.Certificate] = []
    intermediates: list[asn1_x509.Certificate] = []
    descriptions: list[dict] = []
    for cert in certs:
        der = cert.public_bytes(serialization.Encoding.DER)
        converted = asn1_x509.Certificate.load(der)
        is_root = verify_self_signature(cert)
        (roots if is_root else intermediates).append(converted)
        descriptions.append(
            {
                "subject": cert.subject.rfc4514_string(),
                "issuer": cert.issuer.rfc4514_string(),
                "sha256_fingerprint": cert.fingerprint(hashes.SHA256()).hex(),
                "trusted_as_root": is_root,
            }
        )
    if not roots:
        raise RuntimeError("Nenhuma raiz autoassinada valida foi encontrada no pacote")
    return roots, intermediates, descriptions


def serialise(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, (list, tuple, set)):
        return [serialise(item) for item in value]
    if isinstance(value, dict):
        return {str(key): serialise(item) for key, item in value.items()}
    return str(value)


def status_details(status: Any) -> dict:
    fields = [
        "bottom_line",
        "intact",
        "valid",
        "trusted",
        "revoked",
        "coverage",
        "modification_level",
        "docmdp_ok",
        "signer_reported_dt",
        "validation_time",
        "timestamp_validity",
        "error_time_horizon",
    ]
    result = {field: serialise(getattr(status, field, None)) for field in fields}
    try:
        result["summary"] = status.summary()
    except Exception:
        result["summary"] = None
    return result


def certificate_details(cert: x509.Certificate) -> dict:
    organizations = [
        attr.value for attr in cert.subject.get_attributes_for_oid(NameOID.ORGANIZATION_NAME)
    ]
    common_names = [
        attr.value for attr in cert.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    ]
    cpf_data = cpf_from_certificate(cert)
    cpf = cpf_data.get("cpf") if cpf_data else None
    policies: list[str] = []
    try:
        cert_policies = cert.extensions.get_extension_for_oid(
            ExtensionOID.CERTIFICATE_POLICIES
        ).value
        policies = [policy.policy_identifier.dotted_string for policy in cert_policies]
    except x509.ExtensionNotFound:
        pass
    return {
        "subject": cert.subject.rfc4514_string(),
        "issuer": cert.issuer.rfc4514_string(),
        "serial_number": str(cert.serial_number),
        "not_valid_before_utc": cert.not_valid_before_utc.isoformat(),
        "not_valid_after_utc": cert.not_valid_after_utc.isoformat(),
        "sha256_fingerprint": cert.fingerprint(hashes.SHA256()).hex(),
        "common_names": common_names,
        "organizations": organizations,
        "is_govbr_profile": any(
            organization.upper() == "GOV-BR" for organization in organizations
        ),
        "certificate_policies": policies,
        "cpf_oid_present": cpf_data is not None,
        "cpf_masked": mask_cpf(cpf),
        "birth_date_present": bool(cpf_data and cpf_data.get("birth_date_ddmmyyyy")),
        "cpf_decode_error": cpf_data.get("error") if cpf_data else None,
    }


def binding_details(signed: bytes, state: dict) -> dict:
    original_path = Path(state["pdf_path"])
    original = original_path.read_bytes()
    expected_hash = state["pdf_sha256"]
    actual_original_hash = sha256_bytes(original)
    prefix_preserved = signed.startswith(original)
    extracted_text = ""
    try:
        reader = PdfReader(BytesIO(signed))
        extracted_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    except Exception:
        pass
    return {
        "original_path": str(original_path),
        "expected_original_sha256": expected_hash,
        "actual_original_sha256": actual_original_hash,
        "original_record_matches_file": expected_hash == actual_original_hash,
        "original_is_exact_prefix_of_signed_pdf": prefix_preserved,
        "bytes_appended_after_original": len(signed) - len(original) if prefix_preserved else None,
        "challenge_id": state["payload"]["challenge_id"],
        "challenge_present_in_extracted_text": state["payload"]["challenge"]
        in extracted_text,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Inspeciona a assinatura GOV.BR da PoC")
    parser.add_argument("--pdf", type=Path, default=DEFAULT_SIGNED)
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--trust", type=Path, default=DEFAULT_TRUST)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    args = parser.parse_args()

    missing = [path for path in (args.pdf, args.state, args.trust) if not path.exists()]
    if missing:
        for path in missing:
            print(f"Arquivo ausente: {path}", file=sys.stderr)
        return 2

    state = json.loads(args.state.read_text(encoding="utf-8"))
    signed_bytes = args.pdf.read_bytes()
    roots, intermediates, trust_descriptions = load_trust(args.trust)
    context = ValidationContext(
        trust_roots=roots,
        other_certs=intermediates,
        allow_fetching=True,
        revocation_mode="soft-fail",
    )

    report: dict[str, Any] = {
        "schema": "br.concordia.poc.validation.v1",
        "validated_at": datetime.now(timezone.utc).isoformat(),
        "signed_pdf": str(args.pdf.resolve()),
        "signed_pdf_sha256": sha256_bytes(signed_bytes),
        "signed_pdf_size": len(signed_bytes),
        "trust_package": {
            "path": str(args.trust.resolve()),
            "sha256": sha256_file(args.trust),
            "revocation_mode": "soft-fail (somente para a prova de conceito)",
            "certificates": trust_descriptions,
        },
        "binding": binding_details(signed_bytes, state),
        "signatures": [],
    }

    with args.pdf.open("rb") as stream:
        reader = PdfFileReader(stream, strict=True)
        signatures = list(reader.embedded_signatures)
        report["signature_count"] = len(signatures)
        for embedded in signatures:
            signer_asn1 = embedded.signer_cert
            signer_crypto = x509.load_der_x509_certificate(signer_asn1.dump())
            item: dict[str, Any] = {
                "field_name": embedded.field_name,
                "self_reported_timestamp": serialise(embedded.self_reported_timestamp),
                "docmdp_level": serialise(embedded.docmdp_level),
                "certificate": certificate_details(signer_crypto),
            }
            try:
                status = validate_pdf_signature(
                    embedded,
                    signer_validation_context=context,
                    ts_validation_context=context,
                    skip_diff=False,
                )
                item["validation"] = status_details(status)
            except Exception as exc:
                item["validation_error"] = {
                    "type": type(exc).__name__,
                    "message": str(exc),
                }
            report["signatures"].append(item)

    signature = report["signatures"][0] if len(report["signatures"]) == 1 else None
    validation = signature.get("validation", {}) if signature else {}
    certificate = signature.get("certificate", {}) if signature else {}
    binding = report["binding"]
    report["poc_result"] = {
        "exactly_one_signature": report["signature_count"] == 1,
        "cryptographic_integrity": validation.get("intact") is True,
        "certificate_trusted": validation.get("trusted") is True,
        "validator_bottom_line": validation.get("bottom_line") is True,
        "govbr_certificate_profile": certificate.get("is_govbr_profile") is True,
        "cpf_extracted": certificate.get("cpf_oid_present") is True
        and certificate.get("cpf_decode_error") is None,
        "original_pdf_preserved_as_prefix": binding[
            "original_is_exact_prefix_of_signed_pdf"
        ],
        "challenge_found": binding["challenge_present_in_extracted_text"],
    }
    report["poc_result"]["all_strict_checks_passed"] = all(
        report["poc_result"].values()
    )

    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    result = report["poc_result"]
    print(f"Assinaturas encontradas: {report['signature_count']}")
    print(f"Perfil GOV.BR: {result['govbr_certificate_profile']}")
    print(f"CPF extraido: {result['cpf_extracted']}")
    if signature:
        print(f"CPF: {signature['certificate'].get('cpf_masked')}")
    print(f"Integridade criptografica: {result['cryptographic_integrity']}")
    print(f"Cadeia confiavel: {result['certificate_trusted']}")
    print(f"PDF original preservado: {result['original_pdf_preserved_as_prefix']}")
    print(f"Resultado estrito: {result['all_strict_checks_passed']}")
    print(f"Relatorio: {args.report}")
    return 0 if result["all_strict_checks_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
