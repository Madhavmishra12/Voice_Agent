import uuid
from types import SimpleNamespace

import pytest

from api.db.models import OrganizationModel, UserModel
from api.services import knowledge_bases as kbs

# ----- Pure helpers -----------------------------------------------------------


def test_clean_faqs_drops_blank_rows_and_requires_pairs():
    assert kbs.clean_faqs(
        [{"question": " Fees? ", "answer": " ₹4,999 "}, {"question": "", "answer": ""}]
    ) == [{"question": "Fees?", "answer": "₹4,999"}]
    with pytest.raises(kbs.KnowledgeBaseError):
        kbs.clean_faqs([{"question": "Only a question", "answer": ""}])


def test_faq_markdown_lists_each_pair():
    text = kbs.faq_markdown("GrowQR", [{"question": "Price?", "answer": "Free"}])
    assert text.startswith("# GrowQR: frequently asked questions")
    assert "## Price?\n\nFree" in text


def test_extract_page_keeps_content_and_drops_chrome():
    html = """<html><head><title>About us</title><script>x()</script></head>
    <body><nav>Menu</nav><h1>GrowQR</h1><p>We help   students grow.</p>
    <a href="/pricing#top">Pricing</a><a href="mailto:a@b.c">Mail</a>
    <footer>Copyright</footer></body></html>"""
    page = kbs.extract_page("https://growqr.ai/about", html)
    assert page.title == "About us"
    assert page.text == "# GrowQR\n\nWe help students grow."
    assert page.links == ["https://growqr.ai/pricing"]


def test_rank_passages_prefers_matching_text():
    results = kbs.rank_passages(
        "How much does the accelerator cost?",
        [
            ("faq.md", "## Price\n\nThe Career Accelerator costs ₹4,999 per quarter."),
            ("about.md", "We were founded in Delhi."),
        ],
    )
    assert results[0]["filename"] == "faq.md"
    assert all(r["filename"] != "about.md" for r in results)
    assert kbs.rank_passages("the and of", [("a.md", "the and of")]) == []


def test_page_filename_and_normalize_url():
    assert kbs.normalize_url("growqr.ai/pricing#plans") == "https://growqr.ai/pricing"
    assert kbs.page_filename("https://growqr.ai/") == "growqr.ai - home.md"
    assert kbs.page_filename("https://growqr.ai/a/b") == "growqr.ai - a - b.md"


@pytest.mark.asyncio
async def test_crawl_rejects_private_addresses():
    with pytest.raises(kbs.KnowledgeBaseError, match="public website"):
        await kbs.crawl_site("http://127.0.0.1:8000/admin", whole_site=False)


# ----- Database-backed --------------------------------------------------------


@pytest.fixture
async def workspace(db_session, async_session):
    org = OrganizationModel(provider_id=f"kb-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"kb-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()
    return SimpleNamespace(
        org=org, user=SimpleNamespace(id=user.id, provider_id=user.provider_id)
    )


@pytest.mark.asyncio
async def test_faqs_become_one_document_and_stats_count_sources(
    db_session, workspace, monkeypatch
):
    stored, queued = {}, []

    async def fake_store(key, data):
        stored[key] = data
        return True

    async def fake_enqueue(**kwargs):
        queued.append(kwargs)

    monkeypatch.setattr(kbs.storage_fs, "acreate_file_from_bytes", fake_store)
    monkeypatch.setattr(kbs, "enqueue_document_processing", fake_enqueue)
    org_id = workspace.org.id

    kb = await db_session.create_knowledge_base(
        org_id, workspace.user.id, name="GrowQR"
    )
    kb = await kbs.save_faqs(
        kb, workspace.user, [{"question": "Price?", "answer": "Free"}]
    )
    assert kb.faq_document_id is not None
    assert len(queued) == 1 and queued[0]["retrieval_mode"] == "full_document"

    page = await kbs.create_text_document(
        kb,
        workspace.user,
        "growqr.ai - home.md",
        "# Home\n\nHello",
        "https://growqr.ai/",
    )
    assert page.knowledge_base_id == kb.id

    ((row, stats),) = await db_session.list_knowledge_bases_with_stats(org_id)
    assert row.id == kb.id
    assert stats["web_pages"] == 1
    assert stats["documents"] == 0  # the FAQ document is not counted as an upload
    assert stats["faq_entries"] == 1
    assert stats["processing"] == 2

    assert await db_session.get_knowledge_base(org_id + 999_999, kb.uuid) is None

    await db_session.delete_knowledge_base(kb.id, org_id)
    assert await db_session.get_knowledge_base(org_id, kb.uuid) is None
    assert await db_session.get_documents_for_organization(org_id) == []
