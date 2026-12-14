"""Local knowledge-base document conversion and chunking.

Runs entirely on this server: documents are never sent to a third-party
processing service. Returns the same shape the knowledge-base task expects:

    {
        "mode": "chunked" | "full_document",
        "full_text": str,            # full_document mode
        "chunks": [ {chunk_text, contextualized_text, chunk_index,
                     chunk_metadata, token_count}, ... ],   # chunked mode
        "docling_metadata": {...},
    }
"""

from __future__ import annotations

import json
import os
import re

SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md", ".markdown", ".json", ".csv"}

# Rough token estimate (~0.75 words per token for English text).
_WORDS_PER_TOKEN = 0.75


class UnsupportedDocumentError(ValueError):
    pass


def _estimate_tokens(text: str) -> int:
    return max(1, int(len(text.split()) / _WORDS_PER_TOKEN))


def _extract_pdf(path: str) -> tuple[str, dict]:
    from pypdf import PdfReader

    reader = PdfReader(path)
    pages = []
    for page in reader.pages:
        pages.append((page.extract_text() or "").strip())
    return "\n\n".join(p for p in pages if p), {"page_count": len(reader.pages)}


def _extract_docx(path: str) -> tuple[str, dict]:
    import docx

    document = docx.Document(path)
    parts: list[str] = []
    for para in document.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style = (para.style.name or "").lower() if para.style is not None else ""
        if style.startswith("heading"):
            level = "".join(ch for ch in style if ch.isdigit()) or "1"
            parts.append(f"{'#' * min(int(level), 6)} {text}")
        else:
            parts.append(text)
    for table in document.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    return "\n\n".join(parts), {"paragraph_count": len(document.paragraphs)}


def _extract_text_file(path: str, ext: str) -> tuple[str, dict]:
    with open(path, "rb") as f:
        raw = f.read()
    text = raw.decode("utf-8", errors="replace")
    if ext == ".json":
        try:
            text = json.dumps(json.loads(text), indent=2, ensure_ascii=False)
        except ValueError:
            pass
    return text, {}


def extract_text(
    path: str, filename: str, content_type: str | None = None
) -> tuple[str, dict]:
    """Return (text, metadata) for a supported document."""
    ext = os.path.splitext(filename or "")[1].lower()
    if not ext and content_type:
        if "pdf" in content_type:
            ext = ".pdf"
        elif "wordprocessingml" in content_type:
            ext = ".docx"
        elif content_type.startswith("text/"):
            ext = ".txt"

    if ext == ".pdf":
        text, meta = _extract_pdf(path)
    elif ext == ".docx":
        text, meta = _extract_docx(path)
    elif ext in {".txt", ".md", ".markdown", ".json", ".csv"}:
        text, meta = _extract_text_file(path, ext)
    elif ext == ".doc":
        raise UnsupportedDocumentError(
            "Old Word .doc files are not supported. Save the file as .docx or PDF and upload it again."
        )
    else:
        raise UnsupportedDocumentError(
            f"Unsupported file type '{ext or content_type}'. "
            f"Supported: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
        )

    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    meta = {**meta, "processor": "local", "extension": ext, "char_count": len(text)}
    return text, meta


def _split_sentences(paragraph: str) -> list[str]:
    parts = re.split(r"(?<=[.!?।])\s+", paragraph)
    return [p.strip() for p in parts if p.strip()]


def chunk_text(text: str, max_tokens: int = 128) -> list[dict]:
    """Split text into chunks of roughly ``max_tokens`` tokens.

    Paragraphs are kept together where possible; long paragraphs are split on
    sentences, and very long sentences on words. Each chunk is prefixed with
    the nearest preceding Markdown heading as context.
    """
    max_tokens = max(32, int(max_tokens or 128))
    max_words = max(16, int(max_tokens * _WORDS_PER_TOKEN))

    units: list[tuple[str, str]] = []  # (heading, text)
    heading = ""
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        if re.match(r"^#{1,6}\s", para) and len(para.split()) <= 20:
            heading = para.lstrip("#").strip()
            continue
        if len(para.split()) <= max_words:
            units.append((heading, para))
            continue
        for sentence in _split_sentences(para):
            words = sentence.split()
            if len(words) <= max_words:
                units.append((heading, sentence))
            else:
                for i in range(0, len(words), max_words):
                    units.append((heading, " ".join(words[i : i + max_words])))

    chunks: list[dict] = []
    current: list[str] = []
    current_heading = ""
    current_words = 0

    def flush():
        nonlocal current, current_words
        if not current:
            return
        body = "\n\n".join(current)
        contextualized = f"{current_heading}\n\n{body}" if current_heading else body
        chunks.append(
            {
                "chunk_text": body,
                "contextualized_text": contextualized,
                "chunk_index": len(chunks),
                "chunk_metadata": {"heading": current_heading}
                if current_heading
                else {},
                "token_count": _estimate_tokens(body),
            }
        )
        current = []
        current_words = 0

    for unit_heading, unit in units:
        n = len(unit.split())
        if current and (
            unit_heading != current_heading or current_words + n > max_words
        ):
            flush()
        if not current:
            current_heading = unit_heading
        current.append(unit)
        current_words += n
    flush()
    return chunks


def process_document(
    file_path: str,
    filename: str,
    content_type: str | None,
    retrieval_mode: str = "chunked",
    max_tokens: int = 128,
) -> dict:
    text, meta = extract_text(file_path, filename, content_type)
    if not text:
        raise ValueError(
            "No text could be extracted from this document. "
            "Scanned PDFs (images only) are not supported."
        )
    if retrieval_mode == "full_document":
        return {
            "mode": "full_document",
            "full_text": text,
            "chunks": [],
            "docling_metadata": meta,
        }
    chunks = chunk_text(text, max_tokens=max_tokens)
    meta["chunk_count"] = len(chunks)
    return {
        "mode": "chunked",
        "full_text": None,
        "chunks": chunks,
        "docling_metadata": meta,
    }
