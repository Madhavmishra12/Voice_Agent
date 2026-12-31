"""Turn a resume file into plain text, on this server.

Backends, best first, each used only when installed:

* pypdf for PDFs and our own python-docx reader for Word (always installed).
* Docling (``pip install docling``), optional: a layout model for PDFs, chosen
  with RESUME_PDF_READER=docling, or used for scans when Tesseract is missing.
* LibreOffice (``soffice``) converts legacy .doc, .rtf and .odt to DOCX first.
* Tesseract (``tesseract`` binary) reads scanned PDFs and photos.

A PDF page whose text layer is empty or garbled is treated as scanned. When it
cannot be read because OCR is not installed, ``ResumeExtractionError`` says so
instead of passing an empty resume to the parser.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field

SUPPORTED_EXTENSIONS = {
    ".pdf",
    ".docx",
    ".doc",
    ".rtf",
    ".odt",
    ".txt",
    ".png",
    ".jpg",
    ".jpeg",
    ".tif",
    ".tiff",
    ".webp",
}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp"}
LEGACY_OFFICE_EXTENSIONS = {".doc", ".rtf", ".odt"}

# A page with fewer readable characters than this has no usable text layer.
MIN_PAGE_CHARS = 40
# Share of characters that must be letters, digits, spaces or punctuation.
MIN_READABLE_RATIO = 0.85
MAX_TEXT_CHARS = 60_000


class ResumeExtractionError(ValueError):
    """The file cannot be turned into text; the message is shown to users."""


@dataclass
class Extraction:
    text: str
    method: str
    page_count: int = 0
    ocr_pages: int = 0
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "method": self.method,
            "page_count": self.page_count,
            "ocr_pages": self.ocr_pages,
            "char_count": len(self.text),
            "warnings": self.warnings,
        }


def extension_of(filename: str) -> str:
    return os.path.splitext(filename or "")[1].lower()


def is_supported(filename: str) -> bool:
    return extension_of(filename) in SUPPORTED_EXTENSIONS


def readable_ratio(text: str) -> float:
    if not text:
        return 0.0
    good = sum(
        1
        for ch in text
        if ch.isalnum() or ch.isspace() or ch in ".,;:()[]/-+&@#%'\"|•·–—*!?_"
    )
    return good / len(text)


def page_needs_ocr(text: str) -> bool:
    stripped = re.sub(r"\s+", "", text or "")
    return len(stripped) < MIN_PAGE_CHARS or readable_ratio(text) < MIN_READABLE_RATIO


def clean_text(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:MAX_TEXT_CHARS]


# ---------------------------------------------------------------------------
# Optional tools
# ---------------------------------------------------------------------------


def _docling_available() -> bool:
    if os.getenv("RESUME_DISABLE_DOCLING", "").lower() in {"1", "true", "yes"}:
        return False
    try:
        import docling  # noqa: F401
    except ImportError:
        return False
    return True


def _soffice_path() -> str | None:
    return (
        os.getenv("SOFFICE_PATH")
        or shutil.which("soffice")
        or shutil.which("libreoffice")
        or (
            "/Applications/LibreOffice.app/Contents/MacOS/soffice"
            if os.path.exists("/Applications/LibreOffice.app/Contents/MacOS/soffice")
            else None
        )
    )


def _tesseract_path() -> str | None:
    return os.getenv("TESSERACT_PATH") or shutil.which("tesseract")


def ocr_available() -> bool:
    return _tesseract_path() is not None


def capabilities() -> dict:
    """Which optional backends this server has, for the UI and logs."""
    return {
        "docling": _docling_available(),
        "legacy_office": _soffice_path() is not None,
        "ocr": ocr_available(),
    }


def _ocr_image(path: str) -> str:
    tesseract = _tesseract_path()
    if not tesseract:
        raise ResumeExtractionError(
            "This resume is a scanned image, and text recognition (OCR) is not "
            "installed on this server. Ask your administrator to install "
            "Tesseract, or upload a PDF or Word version."
        )
    languages = os.getenv("RESUME_OCR_LANGUAGES", "eng")
    result = subprocess.run(
        [tesseract, path, "stdout", "-l", languages, "--psm", "3"],
        capture_output=True,
        timeout=120,
        check=False,
    )
    if result.returncode != 0:
        raise ResumeExtractionError("Text recognition (OCR) failed on this file.")
    return result.stdout.decode("utf-8", errors="replace")


def _render_pdf_page(path: str, page_index: int, out_dir: str) -> str | None:
    """Render one PDF page to PNG with pdftoppm (poppler), if installed."""
    pdftoppm = shutil.which("pdftoppm")
    if not pdftoppm:
        return None
    prefix = os.path.join(out_dir, f"page{page_index}")
    result = subprocess.run(
        [
            pdftoppm,
            "-r",
            "300",
            "-f",
            str(page_index + 1),
            "-l",
            str(page_index + 1),
            "-png",
            "-singlefile",
            path,
            prefix,
        ],
        capture_output=True,
        timeout=120,
        check=False,
    )
    png = prefix + ".png"
    return png if result.returncode == 0 and os.path.exists(png) else None


def _convert_with_soffice(path: str, out_dir: str) -> str:
    soffice = _soffice_path()
    if not soffice:
        raise ResumeExtractionError(
            "Old Word (.doc), .rtf and .odt files need LibreOffice on the server "
            "to be read. Save the resume as PDF or .docx and upload it again."
        )
    result = subprocess.run(
        [
            soffice,
            "--headless",
            "--norestore",
            f"-env:UserInstallation=file://{out_dir}/lo-profile",
            "--convert-to",
            "docx",
            "--outdir",
            out_dir,
            path,
        ],
        capture_output=True,
        timeout=180,
        check=False,
    )
    converted = os.path.join(
        out_dir, os.path.splitext(os.path.basename(path))[0] + ".docx"
    )
    if result.returncode != 0 or not os.path.exists(converted):
        raise ResumeExtractionError("This file could not be converted to read it.")
    return converted


# ---------------------------------------------------------------------------
# Backends
# ---------------------------------------------------------------------------


def _extract_with_docling(path: str) -> tuple[str, int]:
    from docling.document_converter import DocumentConverter

    converter = DocumentConverter()
    result = converter.convert(path)
    document = result.document
    page_count = len(getattr(document, "pages", {}) or {})
    return document.export_to_markdown(), page_count


def _extract_pdf(path: str) -> Extraction:
    from pypdf import PdfReader

    try:
        reader = PdfReader(path)
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception as exc:
                raise ResumeExtractionError(
                    "This PDF is password-protected. Upload an unlocked copy."
                ) from exc
        pages = [(page.extract_text() or "") for page in reader.pages]
    except ResumeExtractionError:
        raise
    except Exception as exc:
        raise ResumeExtractionError("This PDF is damaged and cannot be read.") from exc

    scanned = [i for i, text in enumerate(pages) if page_needs_ocr(text)]
    extraction = Extraction(text="", method="pypdf", page_count=len(pages))

    if scanned and len(scanned) == len(pages) or (scanned and ocr_available()):
        if not ocr_available():
            raise ResumeExtractionError(
                "This resume is a scanned image, and text recognition (OCR) is not "
                "installed on this server. Ask your administrator to install "
                "Tesseract, or upload a PDF or Word version with selectable text."
            )
        with tempfile.TemporaryDirectory() as tmp:
            for index in scanned:
                image = _render_pdf_page(path, index, tmp)
                if image is None:
                    extraction.warnings.append(
                        "Scanned pages need poppler (pdftoppm) to be read."
                    )
                    break
                pages[index] = _ocr_image(image)
                extraction.ocr_pages += 1
        if extraction.ocr_pages:
            extraction.method = "pypdf+tesseract"
    elif scanned:
        extraction.warnings.append(
            f"{len(scanned)} page(s) look scanned and were skipped (OCR not installed)."
        )

    extraction.text = "\n\n".join(p.strip() for p in pages if p and p.strip())
    return extraction


def _iter_docx_blocks(parent):
    """Yield paragraphs and tables in document order, including nested tables."""
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    element = (
        parent.element.body
        if hasattr(parent, "element") and hasattr(parent.element, "body")
        else parent._element
    )
    for child in element.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            yield Paragraph(child, parent)
        elif tag == "tbl":
            yield Table(child, parent)


def _docx_lines(parent, seen: set) -> list[str]:
    from docx.table import Table

    lines: list[str] = []
    for block in _iter_docx_blocks(parent):
        if isinstance(block, Table):
            for row in block.rows:
                for cell in row.cells:
                    if id(cell._tc) in seen:  # merged cells repeat
                        continue
                    seen.add(id(cell._tc))
                    lines.extend(_docx_lines(cell, seen))
        else:
            text = block.text.strip()
            if text:
                style = (
                    (block.style.name or "").lower() if block.style is not None else ""
                )
                lines.append(f"## {text}" if style.startswith("heading") else text)
    return lines


def _extract_docx(path: str) -> Extraction:
    import docx

    try:
        document = docx.Document(path)
    except Exception as exc:
        raise ResumeExtractionError(
            "This Word file is damaged and cannot be read."
        ) from exc
    lines: list[str] = []
    for section in document.sections:
        for paragraph in section.header.paragraphs:
            if paragraph.text.strip():
                lines.append(paragraph.text.strip())
    lines.extend(_docx_lines(document, set()))
    # Text boxes (common in designed resumes) are not in the body flow.
    namespace = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    for box in document.element.body.iter(f"{namespace}txbxContent"):
        text = "\n".join(
            "".join(t.text or "" for t in p.iter(f"{namespace}t"))
            for p in box.iter(f"{namespace}p")
        ).strip()
        if text and text not in lines:
            lines.append(text)
    return Extraction(text="\n".join(lines), method="python-docx")


def pdf_reader_choice() -> str:
    """RESUME_PDF_READER: 'auto' (default), 'docling' or 'basic'.

    auto: the basic reader (pypdf), with Tesseract for scanned pages. On test
    scans Tesseract matched 99% of words and kept line breaks, against 88% for
    Docling, at a quarter of the time. Docling is used in auto mode only for a
    scanned PDF when Tesseract is not installed; 'docling' uses it for every PDF.
    """
    choice = os.getenv("RESUME_PDF_READER", "auto").strip().lower()
    return choice if choice in {"auto", "docling", "basic"} else "auto"


def _scanned_page_share(path: str) -> float:
    from pypdf import PdfReader

    try:
        reader = PdfReader(path)
        pages = [page.extract_text() or "" for page in reader.pages]
    except Exception:
        return 0.0
    if not pages:
        return 0.0
    return sum(1 for text in pages if page_needs_ocr(text)) / len(pages)


def _extract_pdf_best(path: str) -> Extraction:
    choice = pdf_reader_choice()
    use_docling = _docling_available() and (
        choice == "docling"
        or (
            choice == "auto"
            and not ocr_available()
            and _scanned_page_share(path) >= 0.5
        )
    )
    if use_docling:
        try:
            text, pages = _extract_with_docling(path)
        except Exception as exc:  # fall back to the basic reader
            extraction = _extract_pdf(path)
            extraction.warnings.append(
                f"Docling failed ({type(exc).__name__}); used the basic reader."
            )
            return extraction
        if not page_needs_ocr(text):
            return Extraction(text=text, method="docling", page_count=pages)
    return _extract_pdf(path)


def extract_resume_text(path: str, filename: str) -> Extraction:
    """Return the resume's text; raise ResumeExtractionError with a user message."""
    ext = extension_of(filename)
    if ext not in SUPPORTED_EXTENSIONS:
        raise ResumeExtractionError(
            f"'{ext or 'This'}' files are not supported. Upload PDF, Word (.docx, "
            ".doc), RTF, ODT, text or an image of the resume."
        )

    with tempfile.TemporaryDirectory() as tmp:
        source = path
        converted_from = None
        if ext in LEGACY_OFFICE_EXTENSIONS:
            source = _convert_with_soffice(path, tmp)
            converted_from, ext = ext, ".docx"

        if ext in IMAGE_EXTENSIONS:
            extraction = Extraction(
                text=_ocr_image(source), method="tesseract", page_count=1, ocr_pages=1
            )
        elif ext == ".txt":
            with open(source, "rb") as handle:
                extraction = Extraction(
                    text=handle.read().decode("utf-8", errors="replace"), method="text"
                )
        elif ext == ".docx":
            extraction = _extract_docx(source)
        else:
            extraction = _extract_pdf_best(source)
        if converted_from:
            extraction.method = f"libreoffice({converted_from})+{extraction.method}"

    extraction.text = clean_text(extraction.text)
    if page_needs_ocr(extraction.text):
        raise ResumeExtractionError(
            "No readable text was found in this resume. If it is a scan or photo, "
            "the server needs text recognition (OCR) installed; otherwise upload "
            "a PDF or Word version."
        )
    return extraction
