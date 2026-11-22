from __future__ import annotations

import argparse
import hashlib
import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PDF = ROOT / "output" / "pdf" / "concordia-desafio-govbr.pdf"
DEFAULT_STATE = ROOT / "output" / "poc" / "challenge.json"


def canonical_json(value: dict) -> bytes:
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def draw_paragraph(
    pdf: canvas.Canvas,
    text: str,
    style: ParagraphStyle,
    x: float,
    y_top: float,
    width: float,
) -> float:
    paragraph = Paragraph(text, style)
    _, height = paragraph.wrap(width, A4[1])
    paragraph.drawOn(pdf, x, y_top - height)
    return y_top - height


def make_payload() -> dict:
    issued = datetime.now(timezone.utc).replace(microsecond=0)
    return {
        "schema": "br.concordia.poc.govbr.v1",
        "challenge_id": str(uuid.uuid4()),
        "challenge": secrets.token_urlsafe(32),
        "issued_at": issued.isoformat().replace("+00:00", "Z"),
        "expires_at": (issued + timedelta(days=7))
        .isoformat()
        .replace("+00:00", "Z"),
        "statement": (
            "Declaro que controlo a identidade GOV.BR utilizada para assinar "
            "este documento e autorizo a validação técnica desta assinatura "
            "para a prova de conceito do projeto Concordia."
        ),
    }


def create_pdf(path: Path, payload: dict, payload_hash: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    width, height = A4
    margin = 24 * mm
    content_width = width - 2 * margin

    pdf = canvas.Canvas(str(path), pagesize=A4, pageCompression=1)
    pdf.setTitle("Concordia - desafio de assinatura GOV.BR")
    pdf.setAuthor("Projeto Concordia")
    pdf.setSubject("Prova de conceito de identidade e assinatura GOV.BR")
    pdf.setCreator("Concordia PoC")

    navy = colors.HexColor("#17324D")
    blue = colors.HexColor("#176B87")
    pale = colors.HexColor("#EDF5F7")
    gray = colors.HexColor("#52606D")
    light_gray = colors.HexColor("#D9E2E8")

    pdf.setFillColor(navy)
    pdf.rect(0, height - 38 * mm, width, 38 * mm, stroke=0, fill=1)
    pdf.setFillColor(colors.white)
    pdf.setFont("Helvetica-Bold", 19)
    pdf.drawString(margin, height - 20 * mm, "CONCORDIA")
    pdf.setFont("Helvetica", 10)
    pdf.drawString(margin, height - 28 * mm, "Prova de conceito de assinatura GOV.BR")

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "Title",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=16,
        leading=20,
        textColor=navy,
        alignment=TA_LEFT,
        spaceAfter=8,
    )
    body_style = ParagraphStyle(
        "Body",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=10.5,
        leading=15,
        textColor=colors.HexColor("#263238"),
        alignment=TA_LEFT,
    )
    label_style = ParagraphStyle(
        "Label",
        parent=body_style,
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=11,
        textColor=gray,
    )
    mono_style = ParagraphStyle(
        "Mono",
        parent=body_style,
        fontName="Courier",
        fontSize=7.4,
        leading=10,
        textColor=navy,
    )
    signature_style = ParagraphStyle(
        "Signature",
        parent=body_style,
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=13,
        alignment=TA_CENTER,
        textColor=blue,
    )

    y = height - 55 * mm
    y = draw_paragraph(pdf, "Desafio individual de verificação", title_style, margin, y, content_width)
    y -= 4 * mm
    y = draw_paragraph(
        pdf,
        "Este documento foi gerado exclusivamente para verificar se uma assinatura "
        "eletrônica GOV.BR pode identificar o signatário e permanecer vinculada ao "
        "conteúdo originalmente emitido pelo sistema.",
        body_style,
        margin,
        y,
        content_width,
    )

    y -= 8 * mm
    pdf.setFillColor(pale)
    pdf.roundRect(margin, y - 42 * mm, content_width, 42 * mm, 4 * mm, stroke=0, fill=1)
    box_x = margin + 7 * mm
    box_w = content_width - 14 * mm
    y_box = y - 7 * mm
    y_box = draw_paragraph(pdf, "DECLARAÇÃO", label_style, box_x, y_box, box_w)
    y_box -= 3 * mm
    draw_paragraph(pdf, payload["statement"], body_style, box_x, y_box, box_w)
    y -= 52 * mm

    fields = [
        ("Identificador", payload["challenge_id"]),
        ("Emitido em", payload["issued_at"]),
        ("Válido até", payload["expires_at"]),
        ("Desafio", payload["challenge"]),
        ("Hash do conteúdo", payload_hash),
    ]
    for label, value in fields:
        y = draw_paragraph(pdf, label.upper(), label_style, margin, y, content_width)
        y -= 1.5 * mm
        y = draw_paragraph(pdf, value, mono_style, margin, y, content_width)
        y -= 4 * mm

    signature_height = 42 * mm
    signature_y = 34 * mm
    pdf.setStrokeColor(blue)
    pdf.setLineWidth(1.2)
    pdf.setDash(5, 3)
    pdf.roundRect(
        margin,
        signature_y,
        content_width,
        signature_height,
        3 * mm,
        stroke=1,
        fill=0,
    )
    pdf.setDash()
    draw_paragraph(
        pdf,
        "POSICIONE A REPRESENTAÇÃO VISUAL DA ASSINATURA NESTA ÁREA",
        signature_style,
        margin + 10 * mm,
        signature_y + 25 * mm,
        content_width - 20 * mm,
    )

    pdf.setStrokeColor(light_gray)
    pdf.line(margin, 22 * mm, width - margin, 22 * mm)
    pdf.setFillColor(gray)
    pdf.setFont("Helvetica", 7.5)
    pdf.drawString(margin, 16 * mm, "Não edite, imprima ou converta este arquivo antes ou depois de assinar.")
    pdf.drawRightString(width - margin, 16 * mm, "Pagina 1 de 1")

    pdf.showPage()
    pdf.save()


def main() -> int:
    parser = argparse.ArgumentParser(description="Gera um PDF-desafio da PoC GOV.BR")
    parser.add_argument("--pdf", type=Path, default=DEFAULT_PDF)
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE)
    args = parser.parse_args()

    payload = make_payload()
    payload_hash = hashlib.sha256(canonical_json(payload)).hexdigest()
    create_pdf(args.pdf, payload, payload_hash)

    record = {
        "payload": payload,
        "payload_sha256": payload_hash,
        "pdf_path": str(args.pdf.resolve()),
        "pdf_sha256": sha256_file(args.pdf),
        "pdf_size": args.pdf.stat().st_size,
    }
    args.state.parent.mkdir(parents=True, exist_ok=True)
    args.state.write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print(f"PDF: {args.pdf}")
    print(f"Registro: {args.state}")
    print(f"SHA-256: {record['pdf_sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
