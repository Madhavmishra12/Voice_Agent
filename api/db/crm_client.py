from datetime import UTC, datetime

from sqlalchemy import case, func, or_
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import (
    CRMContactModel,
    CRMTaskModel,
    UserModel,
    WorkflowModel,
    WorkflowRunModel,
)


class CRMClient(BaseDBClient):
    async def get_crm_owner_emails(self, user_ids: list[int]) -> dict[int, str | None]:
        if not user_ids:
            return {}
        async with self.async_session() as session:
            result = await session.execute(
                select(UserModel.id, UserModel.email).where(UserModel.id.in_(user_ids))
            )
            return {user_id: email for user_id, email in result.all()}

    async def get_crm_contact(
        self, contact_id: int, organization_id: int
    ) -> CRMContactModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel).where(
                    CRMContactModel.id == contact_id,
                    CRMContactModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def list_crm_contact_created_times(
        self, organization_id: int, *, created_from: datetime, created_to: datetime
    ) -> list[datetime]:
        """When each lead in the window was created, for dashboard trends."""
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel.created_at).where(
                    CRMContactModel.organization_id == organization_id,
                    CRMContactModel.created_at >= created_from,
                    CRMContactModel.created_at < created_to,
                )
            )
            return [value for value in result.scalars().all() if value is not None]

    async def list_crm_contacts(
        self,
        organization_id: int,
        *,
        search: str | None = None,
        stage: str | None = None,
        created_from: datetime | None = None,
        created_to: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> tuple[list[CRMContactModel], int]:
        filters = [CRMContactModel.organization_id == organization_id]
        if stage:
            filters.append(CRMContactModel.stage == stage)
        if created_from:
            filters.append(CRMContactModel.created_at >= created_from)
        if created_to:
            filters.append(CRMContactModel.created_at < created_to)
        if search:
            pattern = f"%{search.strip()}%"
            filters.append(
                or_(
                    CRMContactModel.name.ilike(pattern),
                    CRMContactModel.phone.ilike(pattern),
                    CRMContactModel.email.ilike(pattern),
                    CRMContactModel.company.ilike(pattern),
                )
            )

        async with self.async_session() as session:
            total = await session.scalar(
                select(func.count(CRMContactModel.id)).where(*filters)
            )
            result = await session.execute(
                select(CRMContactModel)
                .where(*filters)
                .order_by(CRMContactModel.updated_at.desc(), CRMContactModel.id.desc())
                .limit(limit)
                .offset(offset)
            )
            return result.scalars().all(), int(total or 0)

    async def get_crm_stage_counts(self, organization_id: int) -> dict[str, int]:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel.stage, func.count(CRMContactModel.id))
                .where(CRMContactModel.organization_id == organization_id)
                .group_by(CRMContactModel.stage)
            )
            return {stage: int(count) for stage, count in result.all()}

    async def get_crm_call_activity(
        self, organization_id: int, phones: list[str]
    ) -> dict[str, dict[str, object]]:
        """Summarize stored voice calls matching the page's contact phone numbers."""
        normalized_phones = {
            "".join(character for character in phone if character.isdigit())
            for phone in phones
            if phone
        }
        normalized_phones.discard("")
        if not normalized_phones:
            return {}

        phone_expr = func.coalesce(
            WorkflowRunModel.gathered_context["customer_phone_number"].as_string(),
            WorkflowRunModel.initial_context["phone_number"].as_string(),
            WorkflowRunModel.initial_context["caller_number"].as_string(),
            WorkflowRunModel.initial_context["called_number"].as_string(),
        )
        normalized_expr = func.regexp_replace(phone_expr, "[^0-9]", "", "g")
        async with self.async_session() as session:
            result = await session.execute(
                select(
                    normalized_expr.label("phone"),
                    func.count(WorkflowRunModel.id).label("call_count"),
                    func.max(WorkflowRunModel.created_at).label("last_call_at"),
                )
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    WorkflowModel.organization_id == organization_id,
                    WorkflowRunModel.call_type.in_(["inbound", "outbound"]),
                    normalized_expr.in_(normalized_phones),
                )
                .group_by(normalized_expr)
            )
            return {
                phone: {"call_count": int(count), "last_call_at": last_call_at}
                for phone, count, last_call_at in result.all()
            }

    async def create_crm_contact(
        self, organization_id: int, owner_user_id: int, **contact_fields
    ) -> CRMContactModel:
        async with self.async_session() as session:
            contact = CRMContactModel(
                organization_id=organization_id,
                owner_user_id=owner_user_id,
                **contact_fields,
            )
            session.add(contact)
            await session.commit()
            await session.refresh(contact)
            return contact

    async def update_crm_contact(
        self, contact_id: int, organization_id: int, **contact_fields
    ) -> CRMContactModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel).where(
                    CRMContactModel.id == contact_id,
                    CRMContactModel.organization_id == organization_id,
                )
            )
            contact = result.scalar_one_or_none()
            if contact is None:
                return None
            for key, value in contact_fields.items():
                setattr(contact, key, value)
            await session.commit()
            await session.refresh(contact)
            return contact

    async def delete_crm_contact(self, contact_id: int, organization_id: int) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel).where(
                    CRMContactModel.id == contact_id,
                    CRMContactModel.organization_id == organization_id,
                )
            )
            contact = result.scalar_one_or_none()
            if contact is None:
                return False
            await session.delete(contact)
            await session.commit()
            return True

    # ----- Tasks -------------------------------------------------------------

    async def list_crm_tasks(
        self,
        organization_id: int,
        *,
        contact_id: int | None = None,
        status: str | None = None,
        priority: str | None = None,
        assignee_user_id: int | None = None,
        due_from: datetime | None = None,
        due_to: datetime | None = None,
        limit: int = 200,
    ) -> list[tuple[CRMTaskModel, str | None]]:
        """Return tasks with their linked contact's name, open and soonest first."""
        filters = [CRMTaskModel.organization_id == organization_id]
        if contact_id is not None:
            filters.append(CRMTaskModel.contact_id == contact_id)
        if status:
            filters.append(CRMTaskModel.status == status)
        if priority:
            filters.append(CRMTaskModel.priority == priority)
        if assignee_user_id is not None:
            filters.append(CRMTaskModel.assignee_user_id == assignee_user_id)
        if due_from:
            filters.append(CRMTaskModel.due_at >= due_from)
        if due_to:
            filters.append(CRMTaskModel.due_at < due_to)
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMTaskModel, CRMContactModel.name)
                .outerjoin(
                    CRMContactModel,
                    (CRMContactModel.id == CRMTaskModel.contact_id)
                    & (CRMContactModel.organization_id == organization_id),
                )
                .where(*filters)
                .order_by(
                    case((CRMTaskModel.status == "done", 1), else_=0),
                    CRMTaskModel.due_at.asc().nulls_last(),
                    CRMTaskModel.id.desc(),
                )
                .limit(limit)
            )
            return [(task, contact_name) for task, contact_name in result.all()]

    async def get_crm_task(
        self, task_id: int, organization_id: int
    ) -> CRMTaskModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMTaskModel).where(
                    CRMTaskModel.id == task_id,
                    CRMTaskModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def create_crm_task(
        self, organization_id: int, created_by_user_id: int, **task_fields
    ) -> CRMTaskModel:
        async with self.async_session() as session:
            task = CRMTaskModel(
                organization_id=organization_id,
                created_by_user_id=created_by_user_id,
                **task_fields,
            )
            if task.status == "done":
                task.completed_at = datetime.now(UTC)
            session.add(task)
            await session.commit()
            await session.refresh(task)
            return task

    async def update_crm_task(
        self, task_id: int, organization_id: int, **task_fields
    ) -> CRMTaskModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMTaskModel).where(
                    CRMTaskModel.id == task_id,
                    CRMTaskModel.organization_id == organization_id,
                )
            )
            task = result.scalar_one_or_none()
            if task is None:
                return None
            if "status" in task_fields and task_fields["status"] != task.status:
                task.completed_at = (
                    datetime.now(UTC) if task_fields["status"] == "done" else None
                )
            for key, value in task_fields.items():
                setattr(task, key, value)
            await session.commit()
            await session.refresh(task)
            return task

    async def delete_crm_task(self, task_id: int, organization_id: int) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMTaskModel).where(
                    CRMTaskModel.id == task_id,
                    CRMTaskModel.organization_id == organization_id,
                )
            )
            task = result.scalar_one_or_none()
            if task is None:
                return False
            await session.delete(task)
            await session.commit()
            return True
