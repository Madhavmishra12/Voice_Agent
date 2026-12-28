"""Database client for knowledge bases: named collections of sources."""

from datetime import UTC, datetime
from typing import Any, Optional

from sqlalchemy import case, func, update
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import KnowledgeBaseDocumentModel, KnowledgeBaseModel

_UPDATABLE = ("name", "description", "faqs", "faq_document_id")


class KnowledgeBaseCollectionClient(BaseDBClient):
    async def create_knowledge_base(
        self,
        organization_id: int,
        created_by: Optional[int],
        *,
        name: str,
        description: str = "",
        faqs: Optional[list[dict[str, str]]] = None,
    ) -> KnowledgeBaseModel:
        async with self.async_session() as session:
            row = KnowledgeBaseModel(
                organization_id=organization_id,
                created_by=created_by,
                name=name,
                description=description,
                faqs=faqs or [],
            )
            session.add(row)
            await session.commit()
            await session.refresh(row)
            return row

    async def get_knowledge_base(
        self, organization_id: int, knowledge_base_uuid: str
    ) -> Optional[KnowledgeBaseModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(KnowledgeBaseModel).where(
                    KnowledgeBaseModel.organization_id == organization_id,
                    KnowledgeBaseModel.uuid == knowledge_base_uuid,
                    KnowledgeBaseModel.is_active.is_(True),
                )
            )
            return result.scalar_one_or_none()

    async def update_knowledge_base(
        self, knowledge_base_id: int, organization_id: int, **changes: Any
    ) -> Optional[KnowledgeBaseModel]:
        values = {key: value for key, value in changes.items() if key in _UPDATABLE}
        async with self.async_session() as session:
            result = await session.execute(
                select(KnowledgeBaseModel).where(
                    KnowledgeBaseModel.id == knowledge_base_id,
                    KnowledgeBaseModel.organization_id == organization_id,
                )
            )
            row = result.scalar_one_or_none()
            if row is None:
                return None
            for key, value in values.items():
                setattr(row, key, value)
            row.updated_at = datetime.now(UTC)
            await session.commit()
            await session.refresh(row)
            return row

    async def delete_knowledge_base(
        self, knowledge_base_id: int, organization_id: int
    ) -> None:
        """Soft-delete the base and every source in it."""
        async with self.async_session() as session:
            await session.execute(
                update(KnowledgeBaseDocumentModel)
                .where(
                    KnowledgeBaseDocumentModel.knowledge_base_id == knowledge_base_id,
                    KnowledgeBaseDocumentModel.organization_id == organization_id,
                )
                .values(is_active=False, archived_at=datetime.now(UTC))
            )
            await session.execute(
                update(KnowledgeBaseModel)
                .where(
                    KnowledgeBaseModel.id == knowledge_base_id,
                    KnowledgeBaseModel.organization_id == organization_id,
                )
                .values(is_active=False, updated_at=datetime.now(UTC))
            )
            await session.commit()

    async def list_knowledge_bases_with_stats(
        self, organization_id: int
    ) -> list[tuple[KnowledgeBaseModel, dict[str, int]]]:
        """Every active base with its source counts and size."""
        doc = KnowledgeBaseDocumentModel
        stats = (
            select(
                doc.knowledge_base_id.label("kb_id"),
                func.count(case((doc.source_url.isnot(None), 1))).label("web_pages"),
                func.count(
                    case(
                        (
                            doc.source_url.is_(None)
                            & ~doc.id.in_(
                                select(KnowledgeBaseModel.faq_document_id).where(
                                    KnowledgeBaseModel.faq_document_id.isnot(None)
                                )
                            ),
                            1,
                        )
                    )
                ).label("documents"),
                func.count(
                    case((doc.processing_status.in_(("pending", "processing")), 1))
                ).label("processing"),
                func.count(case((doc.processing_status == "failed", 1))).label(
                    "failed"
                ),
                func.coalesce(func.sum(doc.file_size_bytes), 0).label("bytes"),
            )
            .where(doc.organization_id == organization_id, doc.is_active.is_(True))
            .group_by(doc.knowledge_base_id)
            .subquery()
        )
        query = (
            select(KnowledgeBaseModel, stats)
            .outerjoin(stats, stats.c.kb_id == KnowledgeBaseModel.id)
            .where(
                KnowledgeBaseModel.organization_id == organization_id,
                KnowledgeBaseModel.is_active.is_(True),
            )
            .order_by(KnowledgeBaseModel.created_at.desc())
        )
        async with self.async_session() as session:
            rows = (await session.execute(query)).all()
        out = []
        for row in rows:
            kb = row[0]
            out.append(
                (
                    kb,
                    {
                        "documents": row.documents or 0,
                        "web_pages": row.web_pages or 0,
                        "faq_entries": len(kb.faqs or []),
                        "processing": row.processing or 0,
                        "failed": row.failed or 0,
                        "bytes": int(row.bytes or 0),
                    },
                )
            )
        return out

    async def knowledge_base_names_by_id(self, organization_id: int) -> dict[int, dict]:
        async with self.async_session() as session:
            result = await session.execute(
                select(
                    KnowledgeBaseModel.id,
                    KnowledgeBaseModel.uuid,
                    KnowledgeBaseModel.name,
                ).where(
                    KnowledgeBaseModel.organization_id == organization_id,
                    KnowledgeBaseModel.is_active.is_(True),
                )
            )
            return {
                row.id: {"uuid": row.uuid, "name": row.name} for row in result.all()
            }
