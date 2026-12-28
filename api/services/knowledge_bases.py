"""Knowledge bases: named collections of documents, web pages and FAQs.

Every source ends up as a knowledge base document, so agents and processing
treat them alike:

- uploaded files keep the mode the user picked;
- crawled web pages and the FAQ list are stored as Markdown full-text
  documents, which agents read directly and which need no embedding key.

The Test search ranks passages by keyword overlap, so it works whether or not
the workspace has an embedding model configured.
"""

import asyncio
import hashlib
import re
import uuid
from dataclasses import dataclass
from urllib.parse import urldefrag, urljoin, urlparse

import httpx
import lxml.html
from loguru import logger

from api.db import db_client
from api.db.models import KnowledgeBaseDocumentModel, KnowledgeBaseModel
from api.services.knowledge_base_content import (
    enqueue_document_processing,
    read_document_content,
    update_document_content,
)
from api.services.storage import storage_fs
from api.utils.public_url import is_public_http_url

MAX_FAQS = 200
MAX_QUESTION = 500
MAX_ANSWER = 4000
MAX_CRAWL_PAGES = 15
PAGE_TIMEOUT = httpx.Timeout(8.0, connect=5.0)
MAX_PAGE_BYTES = 2 * 1024 * 1024
MIN_PAGE_TEXT = 200
FAQ_FILENAME = "FAQ.md"
_USER_AGENT = "Mozilla/5.0 (compatible; FcousedKnowledgeBot/1.0)"
_SKIP_EXTENSIONS = (
    ".pdf", ".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".zip", ".mp3",
    ".mp4", ".css", ".js", ".ico", ".xml", ".json",
)  # fmt: skip
_STOPWORDS = {
    "a", "an", "and", "are", "can", "do", "does", "for", "how", "i", "in", "is",
    "it", "me", "my", "of", "on", "or", "the", "to", "what", "when", "where",
    "which", "who", "why", "with", "you", "your", "we", "our", "be", "this",
}  # fmt: skip


class KnowledgeBaseError(Exception):
    """A request the knowledge base cannot carry out; the message is user-facing."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


# ----- FAQ ------------------------------------------------------------------


def clean_faqs(faqs: list[dict]) -> list[dict[str, str]]:
    cleaned = []
    for item in faqs:
        question = str(item.get("question") or "").strip()
        answer = str(item.get("answer") or "").strip()
        if not question and not answer:
            continue
        if not question or not answer:
            raise KnowledgeBaseError("Every FAQ needs both a question and an answer.")
        if len(question) > MAX_QUESTION or len(answer) > MAX_ANSWER:
            raise KnowledgeBaseError(
                f"Keep questions under {MAX_QUESTION} and answers under {MAX_ANSWER} characters."
            )
        cleaned.append({"question": question, "answer": answer})
    if len(cleaned) > MAX_FAQS:
        raise KnowledgeBaseError(f"A knowledge base can hold at most {MAX_FAQS} FAQs.")
    return cleaned


def faq_markdown(name: str, faqs: list[dict[str, str]]) -> str:
    lines = [f"# {name}: frequently asked questions", ""]
    for item in faqs:
        lines += [f"## {item['question']}", "", item["answer"], ""]
    return "\n".join(lines).strip() + "\n"


async def save_faqs(
    kb: KnowledgeBaseModel, user, faqs: list[dict[str, str]]
) -> KnowledgeBaseModel:
    """Store the FAQ list and mirror it into the base's FAQ document."""
    doc = (
        await db_client.get_document_by_id(kb.faq_document_id)
        if kb.faq_document_id
        else None
    )
    if doc is not None and (
        not doc.is_active or doc.organization_id != kb.organization_id
    ):
        doc = None
    faq_document_id = doc.id if doc else None

    if not faqs:
        if doc is not None:
            await db_client.delete_document(doc.document_uuid, kb.organization_id)
        faq_document_id = None
    else:
        text = faq_markdown(kb.name, faqs)
        if doc is None:
            doc = await create_text_document(kb, user, FAQ_FILENAME, text)
            faq_document_id = doc.id
        elif await _stored_text(doc) != text:
            if doc.processing_status in ("pending", "processing"):
                raise KnowledgeBaseError(
                    "The FAQ is still being saved. Try again in a few seconds.", 409
                )
            await update_document_content(
                doc, text, doc.file_hash, str(user.provider_id)
            )

    updated = await db_client.update_knowledge_base(
        kb.id, kb.organization_id, faqs=faqs, faq_document_id=faq_document_id
    )
    return updated or kb


async def _stored_text(doc: KnowledgeBaseDocumentModel) -> str | None:
    try:
        return await read_document_content(doc)
    except Exception:
        return None


# ----- Text documents -------------------------------------------------------


async def create_text_document(
    kb: KnowledgeBaseModel,
    user,
    filename: str,
    text: str,
    source_url: str | None = None,
) -> KnowledgeBaseDocumentModel:
    """Store Markdown as a full-text document in ``kb`` and queue processing."""
    data = text.encode("utf-8")
    document_uuid = str(uuid.uuid4())
    s3_key = f"knowledge_base/{kb.organization_id}/{document_uuid}/{filename}"
    if not await storage_fs.acreate_file_from_bytes(s3_key, data):
        raise KnowledgeBaseError("Could not store the document. Try again.", 502)
    document = await db_client.create_document(
        organization_id=kb.organization_id,
        created_by=user.id,
        filename=filename,
        file_size_bytes=len(data),
        file_hash=hashlib.sha256(data).hexdigest(),
        mime_type="text/markdown",
        source_url=source_url,
        custom_metadata={"s3_key": s3_key},
        document_uuid=document_uuid,
        retrieval_mode="full_document",
        knowledge_base_id=kb.id,
    )
    await enqueue_document_processing(
        document_id=document.id,
        s3_key=s3_key,
        organization_id=kb.organization_id,
        created_by_provider_id=str(user.provider_id),
        retrieval_mode="full_document",
    )
    return document


# ----- Website crawl --------------------------------------------------------


@dataclass
class CrawledPage:
    url: str
    title: str
    text: str
    links: list[str]


def normalize_url(url: str) -> str:
    url = url.strip()
    if url and "://" not in url:
        url = f"https://{url}"
    return urldefrag(url)[0]


def extract_page(url: str, html: str) -> CrawledPage:
    tree = lxml.html.fromstring(html)
    # Links first: menus and footers hold most of them and are dropped below.
    links = []
    for href in tree.xpath("//a/@href"):
        absolute = urldefrag(urljoin(url, href))[0]
        if absolute.startswith(("http://", "https://")) and absolute not in links:
            links.append(absolute)
    for bad in tree.xpath(
        "//script|//style|//noscript|//svg|//nav|//footer|//form|//iframe"
    ):
        bad.drop_tree()
    title = (tree.findtext(".//title") or "").strip()
    blocks = []
    for node in tree.xpath(
        "//h1|//h2|//h3|//h4|//p|//li|//td|//th|//blockquote|//dd|//dt"
    ):
        content = " ".join(node.text_content().split())
        if content and (not blocks or blocks[-1] != content):
            prefix = (
                "#" * int(node.tag[1]) + " "
                if node.tag in ("h1", "h2", "h3", "h4")
                else ""
            )
            blocks.append(prefix + content)
    if not blocks:
        body = tree.find(".//body")
        blocks = [" ".join((body if body is not None else tree).text_content().split())]
    return CrawledPage(url=url, title=title, text="\n\n".join(blocks), links=links)


async def _fetch_html(client: httpx.AsyncClient, url: str) -> tuple[str, str] | None:
    """Fetch ``url`` following up to 3 redirects, each checked to be public."""
    for _ in range(4):
        if not await asyncio.to_thread(is_public_http_url, url):
            return None
        response = await client.get(url)
        if response.is_redirect and response.headers.get("location"):
            url = normalize_url(urljoin(url, response.headers["location"]))
            continue
        if response.status_code >= 400:
            return None
        if "html" not in response.headers.get("content-type", ""):
            return None
        if len(response.content) > MAX_PAGE_BYTES:
            return None
        return url, response.text
    return None


async def crawl_site(start_url: str, whole_site: bool) -> list[CrawledPage]:
    start_url = normalize_url(start_url)
    if not await asyncio.to_thread(is_public_http_url, start_url):
        raise KnowledgeBaseError("Enter a public website address (http or https).")
    host = _site(start_url)
    limit = MAX_CRAWL_PAGES if whole_site else 1
    queue, seen, pages = [start_url], {_canon(start_url)}, []
    page_hashes: set[str] = set()
    async with httpx.AsyncClient(
        timeout=PAGE_TIMEOUT,
        follow_redirects=False,
        headers={"User-Agent": _USER_AGENT},
    ) as client:
        while queue and len(pages) < limit:
            url = queue.pop(0)
            try:
                fetched = await _fetch_html(client, url)
            except httpx.HTTPError as exc:
                logger.info(f"Knowledge base crawl skipped {url}: {exc}")
                continue
            if fetched is None:
                continue
            final_url, html = fetched
            try:
                page = extract_page(final_url, html)
            except Exception:
                continue
            seen.add(_canon(final_url))
            digest = hashlib.sha256(page.text.encode()).hexdigest()
            if len(page.text) >= MIN_PAGE_TEXT and digest not in page_hashes:
                page_hashes.add(digest)
                pages.append(page)
            if whole_site:
                for link in page.links:
                    parsed = urlparse(link)
                    if (
                        _site(link) == host
                        and _canon(link) not in seen
                        and not parsed.path.lower().endswith(_SKIP_EXTENSIONS)
                    ):
                        seen.add(_canon(link))
                        queue.append(link)
    if not pages:
        raise KnowledgeBaseError(
            "No readable text was found at that address. Check the URL or try a specific page."
        )
    return pages


def _site(url: str) -> str:
    """Host without a leading ``www.``, so both spellings count as one site."""
    host = (urlparse(url).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def _canon(url: str) -> str:
    """One spelling per page: no www, no trailing slash."""
    parsed = urlparse(url)
    path = parsed.path.rstrip("/") or "/"
    return (
        f"{_site(url)}{path}?{parsed.query}" if parsed.query else f"{_site(url)}{path}"
    )


def page_filename(url: str) -> str:
    parsed = urlparse(url)
    path = parsed.path.strip("/").replace("/", " - ") or "home"
    name = re.sub(r"[^A-Za-z0-9 ._-]+", "", f"{parsed.hostname} - {path}")[:110]
    return f"{name}.md"


async def add_website(
    kb: KnowledgeBaseModel, user, url: str, whole_site: bool
) -> list[KnowledgeBaseDocumentModel]:
    pages = await crawl_site(url, whole_site)
    existing = {
        d.source_url
        for d in await db_client.get_documents_for_organization(
            kb.organization_id, knowledge_base_id=kb.id
        )
        if d.source_url
    }
    created = []
    for page in pages:
        if page.url in existing:
            continue
        heading = f"# {page.title or page.url}\n\nSource: {page.url}\n\n"
        created.append(
            await create_text_document(
                kb, user, page_filename(page.url), heading + page.text, page.url
            )
        )
    if not created:
        raise KnowledgeBaseError("Those pages are already in this knowledge base.")
    return created


# ----- Test search ----------------------------------------------------------


def _terms(text: str) -> list[str]:
    return [
        w
        for w in re.findall(r"[\w₹$%]+", text.lower())
        if len(w) > 1 and w not in _STOPWORDS
    ]


def _passages(text: str, size: int = 700) -> list[str]:
    """Split on blank lines, then merge small paragraphs up to ``size`` chars."""
    out, current = [], ""
    for para in re.split(r"\n\s*\n", text):
        para = para.strip()
        if not para:
            continue
        if current and len(current) + len(para) > size:
            out.append(current)
            current = para
        else:
            current = f"{current}\n\n{para}" if current else para
    if current:
        out.append(current)
    return out


def rank_passages(
    query: str, sources: list[tuple[str, str]], limit: int = 5
) -> list[dict]:
    """Top passages for ``query`` from ``(filename, text)`` sources."""
    terms = set(_terms(query))
    if not terms:
        return []
    scored = []
    for filename, text in sources:
        for passage in _passages(text):
            words = _terms(passage)
            if not words:
                continue
            hits = sum(1 for w in words if w in terms)
            covered = len(terms & set(words))
            if covered:
                score = covered / len(terms) + min(hits, 20) / 100
                scored.append(
                    {"filename": filename, "text": passage, "score": round(score, 3)}
                )
    scored.sort(key=lambda r: r["score"], reverse=True)
    return scored[:limit]


async def search_knowledge_base(kb: KnowledgeBaseModel, query: str) -> list[dict]:
    docs = await db_client.get_documents_for_organization(
        kb.organization_id, processing_status="completed", knowledge_base_id=kb.id
    )
    sources = []
    for doc in docs:
        if doc.full_text:
            sources.append((doc.filename, doc.full_text))
            continue
        chunks = await db_client.get_chunks_for_document(doc.id, kb.organization_id)
        text = "\n\n".join(c.chunk_text for c in chunks if c.chunk_text)
        if text:
            sources.append((doc.filename, text))
    return rank_passages(query, sources)
