"""Knowledge bases: named collections of documents, web pages and FAQs."""

from fastapi import APIRouter, Depends, HTTPException

from api.db import db_client
from api.db.models import KnowledgeBaseModel
from api.routes.knowledge_base import _to_document_response
from api.schemas.knowledge_base import (
    AddWebsiteRequest,
    DocumentResponseSchema,
    KnowledgeBaseCreateRequest,
    KnowledgeBaseDetail,
    KnowledgeBaseListResponse,
    KnowledgeBaseSummary,
    KnowledgeBaseTestRequest,
    KnowledgeBaseTestResponse,
    KnowledgeBaseUpdateRequest,
)
from api.services.auth.depends import get_user
from api.services.knowledge_bases import (
    KnowledgeBaseError,
    add_website,
    clean_faqs,
    save_faqs,
    search_knowledge_base,
)

router = APIRouter(prefix="/knowledge-base/bases", tags=["knowledge-base"])


def _org(user) -> int:
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


def _status(stats: dict) -> str:
    if stats["processing"]:
        return "processing"
    if not (stats["documents"] or stats["web_pages"] or stats["faq_entries"]):
        return "empty"
    if stats["failed"] and stats["failed"] >= stats["documents"] + stats["web_pages"]:
        return "failed"
    return "ready"


def _summary(kb: KnowledgeBaseModel, stats: dict) -> dict:
    return {
        "uuid": kb.uuid,
        "name": kb.name,
        "description": kb.description or "",
        "status": _status(stats),
        "documents": stats["documents"],
        "web_pages": stats["web_pages"],
        "faq_entries": stats["faq_entries"],
        "processing": stats["processing"],
        "failed": stats["failed"],
        "size_bytes": stats["bytes"],
        # About four characters per token.
        "total_tokens": stats["bytes"] // 4,
        "created_at": kb.created_at,
        "updated_at": kb.updated_at,
    }


async def _get(user, kb_uuid: str) -> KnowledgeBaseModel:
    kb = await db_client.get_knowledge_base(_org(user), kb_uuid)
    if kb is None:
        raise HTTPException(status_code=404, detail="Knowledge base not found.")
    return kb


async def _detail(kb: KnowledgeBaseModel) -> KnowledgeBaseDetail:
    stats = next(
        (
            s
            for k, s in await db_client.list_knowledge_bases_with_stats(
                kb.organization_id
            )
            if k.id == kb.id
        ),
        None,
    ) or {
        "documents": 0,
        "web_pages": 0,
        "faq_entries": len(kb.faqs or []),
        "processing": 0,
        "failed": 0,
        "bytes": 0,
    }
    docs = await db_client.get_documents_for_organization(
        kb.organization_id, knowledge_base_id=kb.id
    )
    sources: list[DocumentResponseSchema] = []
    faq_uuid = None
    for doc in docs:
        if doc.id == kb.faq_document_id:
            faq_uuid = doc.document_uuid
            continue
        response = _to_document_response(doc)
        response.knowledge_base_uuid = kb.uuid
        response.knowledge_base_name = kb.name
        sources.append(response)
    return KnowledgeBaseDetail(
        **_summary(kb, stats),
        faqs=kb.faqs or [],
        faq_document_uuid=faq_uuid,
        sources=sources,
    )


def _raise(exc: KnowledgeBaseError):
    raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("", response_model=KnowledgeBaseListResponse)
async def list_knowledge_bases(user=Depends(get_user)):
    rows = await db_client.list_knowledge_bases_with_stats(_org(user))
    return KnowledgeBaseListResponse(
        knowledge_bases=[KnowledgeBaseSummary(**_summary(kb, s)) for kb, s in rows],
        storage_bytes=sum(s["bytes"] for _, s in rows),
    )


@router.post("", response_model=KnowledgeBaseDetail, status_code=201)
async def create_knowledge_base(
    request: KnowledgeBaseCreateRequest, user=Depends(get_user)
):
    try:
        faqs = clean_faqs([f.model_dump() for f in request.faqs])
        kb = await db_client.create_knowledge_base(
            _org(user),
            user.id,
            name=request.name.strip(),
            description=request.description.strip(),
        )
        if faqs:
            kb = await save_faqs(kb, user, faqs)
    except KnowledgeBaseError as exc:
        _raise(exc)
    return await _detail(kb)


@router.get("/{kb_uuid}", response_model=KnowledgeBaseDetail)
async def get_knowledge_base(kb_uuid: str, user=Depends(get_user)):
    return await _detail(await _get(user, kb_uuid))


@router.patch("/{kb_uuid}", response_model=KnowledgeBaseDetail)
async def update_knowledge_base(
    kb_uuid: str, request: KnowledgeBaseUpdateRequest, user=Depends(get_user)
):
    kb = await _get(user, kb_uuid)
    try:
        changes = {}
        if request.name is not None:
            changes["name"] = request.name.strip()
        if request.description is not None:
            changes["description"] = request.description.strip()
        if changes:
            kb = (
                await db_client.update_knowledge_base(
                    kb.id, kb.organization_id, **changes
                )
                or kb
            )
        if request.faqs is not None:
            kb = await save_faqs(
                kb, user, clean_faqs([f.model_dump() for f in request.faqs])
            )
    except KnowledgeBaseError as exc:
        _raise(exc)
    return await _detail(kb)


@router.delete("/{kb_uuid}", status_code=204)
async def delete_knowledge_base(kb_uuid: str, user=Depends(get_user)):
    kb = await _get(user, kb_uuid)
    await db_client.delete_knowledge_base(kb.id, kb.organization_id)


@router.post("/{kb_uuid}/websites", response_model=KnowledgeBaseDetail)
async def add_knowledge_base_website(
    kb_uuid: str, request: AddWebsiteRequest, user=Depends(get_user)
):
    kb = await _get(user, kb_uuid)
    try:
        await add_website(kb, user, request.url, whole_site=request.scope == "site")
    except KnowledgeBaseError as exc:
        _raise(exc)
    return await _detail(kb)


@router.post("/{kb_uuid}/test", response_model=KnowledgeBaseTestResponse)
async def test_knowledge_base(
    kb_uuid: str, request: KnowledgeBaseTestRequest, user=Depends(get_user)
):
    kb = await _get(user, kb_uuid)
    results = await search_knowledge_base(kb, request.query)
    return KnowledgeBaseTestResponse(query=request.query, results=results)
