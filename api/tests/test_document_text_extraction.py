import zipfile
import zlib
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from api.routes import organization as org_routes
from api.services.documents.text_extraction import (
    DocumentTextError,
    extract_document_text,
)


def build_pdf(
    content: bytes, *, compress: bool = True, to_unicode: bytes | None = None
) -> bytes:
    """A minimal valid PDF with one page whose content stream is `content`."""
    stream = zlib.compress(content) if compress else content
    filt = b"/Filter /FlateDecode " if compress else b""
    font = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< "
        + filt
        + b"/Length "
        + str(len(stream)).encode()
        + b" >>\nstream\n"
        + stream
        + b"\nendstream",
        font,
    ]
    if to_unicode is not None:
        objects[4] = b"<< /Type /Font /Subtype /Type0 /BaseFont /X /ToUnicode 6 0 R >>"
        objects.append(
            b"<< /Length "
            + str(len(to_unicode)).encode()
            + b" >>\nstream\n"
            + to_unicode
            + b"\nendstream"
        )
    out = b"%PDF-1.7\n"
    for number, body in enumerate(objects, start=1):
        out += str(number).encode() + b" 0 obj\n" + body + b"\nendobj\n"
    return out + b"trailer\n<< /Root 1 0 R >>\n%%EOF\n"


def test_pdf_lines_kerning_and_escapes():
    content = (
        b"BT /F1 12 Tf 72 720 Td (Opening \\(15 sec\\)) Tj 0 -14 Td "
        b"[(Hel) 20 (lo) -250 (there)] TJ 0 -14 Td (Line three) Tj ET"
    )
    text = extract_document_text("script.pdf", build_pdf(content))
    assert text == "Opening (15 sec)\nHello there\nLine three"


def test_pdf_type0_font_uses_to_unicode_map():
    cmap = (
        b"begincodespacerange <0000> <FFFF> endcodespacerange\n"
        b"2 beginbfchar <0001> <0048> <0002> <0069> endbfchar\n"
        b"1 beginbfrange <0003> <0004> <2019> endbfrange"
    )
    text = extract_document_text(
        "s.pdf", build_pdf(b"BT /F1 12 Tf <000100020003> Tj ET", to_unicode=cmap)
    )
    assert text == "Hi’"


def test_scanned_or_empty_pdf_explains_what_to_do():
    with pytest.raises(DocumentTextError, match="paste the script"):
        extract_document_text(
            "scan.pdf", build_pdf(b"q 100 0 0 100 0 0 cm Q", compress=False)
        )


def test_password_protected_pdf_is_refused():
    data = build_pdf(b"BT ET").replace(b"trailer\n<<", b"trailer\n<< /Encrypt 9 0 R")
    with pytest.raises(DocumentTextError, match="password"):
        extract_document_text("locked.pdf", data)


def test_docx_paragraphs():
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
            '<w:p><w:r><w:t>Greeting:</w:t></w:r><w:r><w:t xml:space="preserve"> Namaste</w:t></w:r></w:p>'
            "<w:p><w:r><w:t>Ask about food</w:t></w:r></w:p></w:body></w:document>",
        )
    assert (
        extract_document_text("script.docx", buffer.getvalue())
        == "Greeting: Namaste\nAsk about food"
    )


def test_unsupported_type_and_size():
    with pytest.raises(DocumentTextError, match="PDF, Word"):
        extract_document_text("script.pages", b"data")
    with pytest.raises(DocumentTextError, match="5 MB"):
        extract_document_text("big.txt", b"a" * (5 * 1024 * 1024 + 1))


class FakeUpload:
    def __init__(self, filename, data):
        self.filename, self._data = filename, data

    async def read(self, size=-1):
        return self._data[:size] if size >= 0 else self._data


USER = SimpleNamespace(id=1, selected_organization_id=3)


@pytest.mark.asyncio
async def test_script_text_endpoint_returns_text_and_truncation():
    response = await org_routes.extract_setup_script_text(
        FakeUpload("script.txt", ("a" * 20001).encode()), USER
    )
    assert response.truncated is True
    assert len(response.text) == 20000
    pdf = await org_routes.extract_setup_script_text(
        FakeUpload(
            "Voice Agent Script.pdf", build_pdf(b"BT /F1 12 Tf (Namaste!) Tj ET")
        ),
        USER,
    )
    assert (pdf.file_name, pdf.text, pdf.truncated) == (
        "Voice Agent Script.pdf",
        "Namaste!",
        False,
    )


@pytest.mark.asyncio
async def test_script_text_endpoint_maps_errors_to_422():
    with pytest.raises(HTTPException) as exc:
        await org_routes.extract_setup_script_text(
            FakeUpload("x.pdf", b"%PDF-1.7 garbage"), USER
        )
    assert exc.value.status_code == 422
