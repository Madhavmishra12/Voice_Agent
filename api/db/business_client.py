"""Products, quotes and invoices, all scoped to one organization."""

from typing import Any

from sqlalchemy import func, or_
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import ProductModel, SalesDocumentModel


class BusinessClient(BaseDBClient):
    # ---- Products -------------------------------------------------------
    async def list_products(
        self,
        organization_id: int,
        *,
        search: str | None = None,
        include_inactive: bool = True,
    ) -> list[ProductModel]:
        query = select(ProductModel).where(
            ProductModel.organization_id == organization_id
        )
        if not include_inactive:
            query = query.where(ProductModel.is_active.is_(True))
        if search:
            pattern = f"%{search.strip()}%"
            query = query.where(
                or_(ProductModel.name.ilike(pattern), ProductModel.sku.ilike(pattern))
            )
        async with self.async_session() as session:
            result = await session.execute(query.order_by(ProductModel.name))
            return list(result.scalars().all())

    async def get_product(
        self, product_id: int, organization_id: int
    ) -> ProductModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ProductModel).where(
                    ProductModel.id == product_id,
                    ProductModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def create_product(
        self, organization_id: int, values: dict[str, Any]
    ) -> ProductModel:
        async with self.async_session() as session:
            product = ProductModel(organization_id=organization_id, **values)
            session.add(product)
            await session.commit()
            await session.refresh(product)
            return product

    async def update_product(
        self, product_id: int, organization_id: int, values: dict[str, Any]
    ) -> ProductModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ProductModel).where(
                    ProductModel.id == product_id,
                    ProductModel.organization_id == organization_id,
                )
            )
            product = result.scalar_one_or_none()
            if product is None:
                return None
            for key, value in values.items():
                setattr(product, key, value)
            await session.commit()
            await session.refresh(product)
            return product

    async def delete_product(self, product_id: int, organization_id: int) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(ProductModel).where(
                    ProductModel.id == product_id,
                    ProductModel.organization_id == organization_id,
                )
            )
            product = result.scalar_one_or_none()
            if product is None:
                return False
            await session.delete(product)
            await session.commit()
            return True

    # ---- Quotes & invoices ----------------------------------------------
    async def list_sales_documents(
        self,
        organization_id: int,
        *,
        kind: str | None = None,
        status: str | None = None,
        contact_id: int | None = None,
        search: str | None = None,
    ) -> list[SalesDocumentModel]:
        query = select(SalesDocumentModel).where(
            SalesDocumentModel.organization_id == organization_id
        )
        if kind:
            query = query.where(SalesDocumentModel.kind == kind)
        if status:
            query = query.where(SalesDocumentModel.status == status)
        if contact_id:
            query = query.where(SalesDocumentModel.contact_id == contact_id)
        if search:
            pattern = f"%{search.strip()}%"
            query = query.where(
                or_(
                    SalesDocumentModel.number.ilike(pattern),
                    SalesDocumentModel.customer_name.ilike(pattern),
                )
            )
        async with self.async_session() as session:
            result = await session.execute(
                query.order_by(SalesDocumentModel.created_at.desc()).limit(500)
            )
            return list(result.scalars().all())

    async def get_sales_document(
        self, document_id: int, organization_id: int
    ) -> SalesDocumentModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(SalesDocumentModel).where(
                    SalesDocumentModel.id == document_id,
                    SalesDocumentModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def next_sales_document_sequence(
        self, organization_id: int, kind: str
    ) -> int:
        async with self.async_session() as session:
            result = await session.execute(
                select(func.count(SalesDocumentModel.id)).where(
                    SalesDocumentModel.organization_id == organization_id,
                    SalesDocumentModel.kind == kind,
                )
            )
            return int(result.scalar() or 0) + 1

    async def sales_document_number_exists(
        self, organization_id: int, kind: str, number: str
    ) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(SalesDocumentModel.id).where(
                    SalesDocumentModel.organization_id == organization_id,
                    SalesDocumentModel.kind == kind,
                    SalesDocumentModel.number == number,
                )
            )
            return result.first() is not None

    async def create_sales_document(
        self, organization_id: int, values: dict[str, Any]
    ) -> SalesDocumentModel:
        async with self.async_session() as session:
            document = SalesDocumentModel(organization_id=organization_id, **values)
            session.add(document)
            await session.commit()
            await session.refresh(document)
            return document

    async def update_sales_document(
        self, document_id: int, organization_id: int, values: dict[str, Any]
    ) -> SalesDocumentModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(SalesDocumentModel).where(
                    SalesDocumentModel.id == document_id,
                    SalesDocumentModel.organization_id == organization_id,
                )
            )
            document = result.scalar_one_or_none()
            if document is None:
                return None
            for key, value in values.items():
                setattr(document, key, value)
            await session.commit()
            await session.refresh(document)
            return document

    async def delete_sales_document(
        self, document_id: int, organization_id: int
    ) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(SalesDocumentModel).where(
                    SalesDocumentModel.id == document_id,
                    SalesDocumentModel.organization_id == organization_id,
                )
            )
            document = result.scalar_one_or_none()
            if document is None:
                return False
            await session.delete(document)
            await session.commit()
            return True
