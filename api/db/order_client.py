"""Customer orders, scoped to one organization."""

from datetime import datetime
from typing import Any

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import OrderModel


class OrderClient(BaseDBClient):
    async def list_orders(
        self,
        organization_id: int,
        *,
        status: str | None = None,
        contact_id: int | None = None,
        search: str | None = None,
        needed_from: datetime | None = None,
        needed_to: datetime | None = None,
        limit: int = 200,
    ) -> list[OrderModel]:
        query = select(OrderModel).where(OrderModel.organization_id == organization_id)
        if status:
            query = query.where(OrderModel.status == status)
        if contact_id is not None:
            query = query.where(OrderModel.contact_id == contact_id)
        if needed_from is not None:
            query = query.where(OrderModel.needed_at >= needed_from)
        if needed_to is not None:
            query = query.where(OrderModel.needed_at < needed_to)
        if search:
            pattern = f"%{search.strip()}%"
            query = query.where(
                or_(
                    OrderModel.number.ilike(pattern),
                    OrderModel.customer_name.ilike(pattern),
                    OrderModel.customer_phone.ilike(pattern),
                )
            )
        query = query.order_by(OrderModel.created_at.desc()).limit(limit)
        async with self.async_session() as session:
            result = await session.execute(query)
            return list(result.scalars().all())

    async def list_order_totals(
        self, organization_id: int, *, created_from: datetime, created_to: datetime
    ) -> list[dict[str, Any]]:
        """Light rows (created_at, total, currency, status) for dashboard sums."""
        query = select(
            OrderModel.created_at,
            OrderModel.total,
            OrderModel.currency,
            OrderModel.status,
        ).where(
            OrderModel.organization_id == organization_id,
            OrderModel.created_at >= created_from,
            OrderModel.created_at < created_to,
        )
        async with self.async_session() as session:
            result = await session.execute(query)
            return [dict(row._mapping) for row in result]

    async def get_order(self, order_id: int, organization_id: int) -> OrderModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(OrderModel).where(
                    OrderModel.id == order_id,
                    OrderModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def get_order_for_run(
        self, workflow_run_id: int, organization_id: int
    ) -> OrderModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(OrderModel).where(
                    OrderModel.workflow_run_id == workflow_run_id,
                    OrderModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def create_order(
        self, organization_id: int, values: dict[str, Any], *, prefix: str = "ORD"
    ) -> OrderModel:
        """Create an order with the next free number, e.g. ORD-0007."""
        for _ in range(5):
            async with self.async_session() as session:
                count = await session.scalar(
                    select(func.count(OrderModel.id)).where(
                        OrderModel.organization_id == organization_id
                    )
                )
                sequence = int(count or 0) + 1
                while await session.scalar(
                    select(OrderModel.id).where(
                        OrderModel.organization_id == organization_id,
                        OrderModel.number == f"{prefix}-{sequence:04d}",
                    )
                ):
                    sequence += 1
                order = OrderModel(
                    organization_id=organization_id,
                    number=f"{prefix}-{sequence:04d}",
                    **values,
                )
                session.add(order)
                try:
                    await session.commit()
                except IntegrityError:
                    await session.rollback()
                    if values.get("workflow_run_id") and await self.get_order_for_run(
                        values["workflow_run_id"], organization_id
                    ):
                        raise
                    continue
                await session.refresh(order)
                return order
        raise RuntimeError("Could not allocate an order number")

    async def update_order(
        self, order_id: int, organization_id: int, values: dict[str, Any]
    ) -> OrderModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(OrderModel).where(
                    OrderModel.id == order_id,
                    OrderModel.organization_id == organization_id,
                )
            )
            order = result.scalar_one_or_none()
            if order is None:
                return None
            for key, value in values.items():
                setattr(order, key, value)
            await session.commit()
            await session.refresh(order)
            return order

    async def delete_order(self, order_id: int, organization_id: int) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(OrderModel).where(
                    OrderModel.id == order_id,
                    OrderModel.organization_id == organization_id,
                )
            )
            order = result.scalar_one_or_none()
            if order is None:
                return False
            await session.delete(order)
            await session.commit()
            return True
