"""Agentic automations and their run history, scoped to one organization."""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import AutomationModel, AutomationRunModel, CRMContactModel


class AutomationClient(BaseDBClient):
    async def list_automations(self, organization_id: int) -> list[AutomationModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(AutomationModel)
                .where(AutomationModel.organization_id == organization_id)
                .order_by(AutomationModel.created_at.desc())
            )
            return list(result.scalars().all())

    async def list_active_automations_for_trigger(
        self, organization_id: int, trigger: str
    ) -> list[AutomationModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(AutomationModel).where(
                    AutomationModel.organization_id == organization_id,
                    AutomationModel.trigger == trigger,
                    AutomationModel.is_active.is_(True),
                )
            )
            return list(result.scalars().all())

    async def get_automation(
        self, automation_id: int, organization_id: int
    ) -> AutomationModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(AutomationModel).where(
                    AutomationModel.id == automation_id,
                    AutomationModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def create_automation(
        self, organization_id: int, values: dict[str, Any]
    ) -> AutomationModel:
        async with self.async_session() as session:
            automation = AutomationModel(organization_id=organization_id, **values)
            session.add(automation)
            await session.commit()
            await session.refresh(automation)
            return automation

    async def update_automation(
        self, automation_id: int, organization_id: int, values: dict[str, Any]
    ) -> AutomationModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(AutomationModel).where(
                    AutomationModel.id == automation_id,
                    AutomationModel.organization_id == organization_id,
                )
            )
            automation = result.scalar_one_or_none()
            if automation is None:
                return None
            for key, value in values.items():
                setattr(automation, key, value)
            await session.commit()
            await session.refresh(automation)
            return automation

    async def delete_automation(self, automation_id: int, organization_id: int) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(AutomationModel).where(
                    AutomationModel.id == automation_id,
                    AutomationModel.organization_id == organization_id,
                )
            )
            automation = result.scalar_one_or_none()
            if automation is None:
                return False
            await session.delete(automation)
            await session.commit()
            return True

    async def create_automation_run(
        self, organization_id: int, automation_id: int, event: dict[str, Any]
    ) -> AutomationRunModel:
        async with self.async_session() as session:
            run = AutomationRunModel(
                organization_id=organization_id,
                automation_id=automation_id,
                event=event,
                status="running",
                next_step=0,
                log=[],
            )
            session.add(run)
            automation = await session.get(AutomationModel, automation_id)
            if automation is not None:
                automation.run_count = (automation.run_count or 0) + 1
                automation.last_run_at = datetime.now(UTC)
            await session.commit()
            await session.refresh(run)
            return run

    async def get_automation_run(self, run_id: int) -> AutomationRunModel | None:
        async with self.async_session() as session:
            return await session.get(AutomationRunModel, run_id)

    async def update_automation_run(
        self, run_id: int, values: dict[str, Any]
    ) -> AutomationRunModel | None:
        async with self.async_session() as session:
            run = await session.get(AutomationRunModel, run_id)
            if run is None:
                return None
            for key, value in values.items():
                setattr(run, key, value)
            await session.commit()
            await session.refresh(run)
            return run

    async def automation_run_summary(self, organization_id: int) -> dict[str, int]:
        """Totals for the Agentic AI list page, across every automation."""
        lead_key = func.coalesce(
            AutomationRunModel.event["contact_id"].as_string(),
            AutomationRunModel.event["phone"].as_string(),
        )
        query = select(
            func.count(AutomationRunModel.id),
            func.count(func.distinct(lead_key)),
            func.count(AutomationRunModel.id).filter(
                AutomationRunModel.status.in_(("running", "waiting"))
            ),
        ).where(AutomationRunModel.organization_id == organization_id)
        async with self.async_session() as session:
            total, leads, running = (await session.execute(query)).one()
        return {"total_runs": total, "leads_reached": leads, "running_now": running}

    async def list_automation_runs(
        self, organization_id: int, automation_id: int | None = None, limit: int = 50
    ) -> list[AutomationRunModel]:
        query = select(AutomationRunModel).where(
            AutomationRunModel.organization_id == organization_id
        )
        if automation_id is not None:
            query = query.where(AutomationRunModel.automation_id == automation_id)
        async with self.async_session() as session:
            result = await session.execute(
                query.order_by(AutomationRunModel.created_at.desc()).limit(limit)
            )
            return list(result.scalars().all())

    async def find_crm_contact_by_phone(
        self, organization_id: int, phone: str
    ) -> CRMContactModel | None:
        digits = "".join(ch for ch in phone or "" if ch.isdigit())
        if len(digits) < 6:
            return None
        normalized = func.regexp_replace(CRMContactModel.phone, "[^0-9]", "", "g")
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel)
                .where(
                    CRMContactModel.organization_id == organization_id,
                    normalized.like(f"%{digits[-10:]}"),
                )
                .order_by(CRMContactModel.updated_at.desc())
                .limit(1)
            )
            return result.scalar_one_or_none()
