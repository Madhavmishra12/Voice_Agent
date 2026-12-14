"""Tests for local knowledge-base document conversion and chunking."""

import pytest

from api.services.local_document_processor import (
    UnsupportedDocumentError,
    chunk_text,
    process_document,
)


def test_markdown_chunks_carry_their_heading(tmp_path):
    path = tmp_path / "faq.md"
    path.write_text("# FAQ\n\nOpen 9 to 5.\n\n## Pricing\n\nPlans start at 10 dollars.")
    result = process_document(str(path), "faq.md", "text/markdown")
    texts = [c["contextualized_text"] for c in result["chunks"]]
    assert texts == ["FAQ\n\nOpen 9 to 5.", "Pricing\n\nPlans start at 10 dollars."]
    assert [c["chunk_index"] for c in result["chunks"]] == [0, 1]


def test_long_text_is_split_within_token_budget():
    text = " ".join(f"Sentence number {i} is here." for i in range(400))
    chunks = chunk_text(text, max_tokens=64)
    assert len(chunks) > 5
    assert all(c["token_count"] <= 70 for c in chunks)


def test_full_document_mode_returns_text(tmp_path):
    path = tmp_path / "a.txt"
    path.write_text("hello world")
    result = process_document(str(path), "a.txt", None, retrieval_mode="full_document")
    assert result["full_text"] == "hello world"
    assert result["chunks"] == []


def test_docx_is_extracted(tmp_path):
    docx = pytest.importorskip("docx")
    document = docx.Document()
    document.add_heading("Refunds", 1)
    document.add_paragraph("Refunds are accepted within 30 days.")
    path = tmp_path / "r.docx"
    document.save(path)
    result = process_document(str(path), "r.docx", None)
    assert "Refunds are accepted" in result["chunks"][0]["chunk_text"]


def test_old_doc_format_is_rejected(tmp_path):
    path = tmp_path / "a.doc"
    path.write_bytes(b"\xd0\xcf\x11\xe0")
    with pytest.raises(UnsupportedDocumentError):
        process_document(str(path), "a.doc", None)
