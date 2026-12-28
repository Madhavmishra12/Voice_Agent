from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import String, and_, func, select

from api.db.base_client import BaseDBClient
from api.db.models import WorkflowModel, WorkflowRunModel
from api.enums import WORKFLOW_RUN_MODES_BY_CHANNEL, WorkflowRunChannel


class ReportsClient(BaseDBClient):
    async def get_lbs_feedback_runs(
        self,
        organization_id: int,
        workflow_id: int,
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> List[Dict[str, Any]]:
        """Fetch Plivo runs for one organization-owned LBS workflow."""
        async with self.async_session() as session:
            query = (
                select(
                    WorkflowRunModel.id,
                    WorkflowRunModel.created_at,
                    WorkflowRunModel.is_completed,
                    WorkflowRunModel.call_type,
                    WorkflowRunModel.usage_info,
                    WorkflowRunModel.initial_context,
                    WorkflowRunModel.gathered_context,
                    WorkflowRunModel.logs,
                    WorkflowRunModel.annotations,
                    WorkflowRunModel.transcript_url,
                )
                .select_from(WorkflowRunModel)
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    WorkflowModel.organization_id == organization_id,
                    WorkflowRunModel.workflow_id == workflow_id,
                    WorkflowRunModel.mode == "plivo",
                )
            )
            if start_utc is not None:
                query = query.where(WorkflowRunModel.created_at >= start_utc)
            if end_utc is not None:
                query = query.where(WorkflowRunModel.created_at < end_utc)

            result = await session.execute(
                query.order_by(
                    WorkflowRunModel.created_at.desc(), WorkflowRunModel.id.desc()
                )
            )
            return [
                {
                    "id": row.id,
                    "created_at": row.created_at,
                    "is_completed": row.is_completed,
                    "call_type": getattr(row.call_type, "value", row.call_type),
                    "usage_info": row.usage_info or {},
                    "initial_context": row.initial_context or {},
                    "gathered_context": row.gathered_context or {},
                    "logs": row.logs or {},
                    "annotations": row.annotations or {},
                    "transcript_url": row.transcript_url,
                }
                for row in result.all()
            ]

    async def get_call_analytics_runs(
        self,
        organization_id: int,
        workflow_id: int | None = None,
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> List[Dict[str, Any]]:
        """Fetch compact, org-scoped fields for voice-call analytics."""
        voice_modes = (
            *WORKFLOW_RUN_MODES_BY_CHANNEL[WorkflowRunChannel.TELEPHONY.value],
            *WORKFLOW_RUN_MODES_BY_CHANNEL[WorkflowRunChannel.WEB.value],
        )

        async with self.async_session() as session:
            query = (
                select(
                    WorkflowRunModel.call_type,
                    WorkflowRunModel.is_completed,
                    WorkflowRunModel.recording_url,
                    WorkflowRunModel.transcript_url,
                    WorkflowRunModel.logs,
                    WorkflowRunModel.extra,
                    WorkflowRunModel.gathered_context["mapped_call_disposition"]
                    .as_string()
                    .label("disposition"),
                    WorkflowRunModel.usage_info["call_duration_seconds"]
                    .as_string()
                    .label("duration_seconds"),
                )
                .select_from(WorkflowRunModel)
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    WorkflowModel.organization_id == organization_id,
                    WorkflowRunModel.mode.in_(voice_modes),
                )
            )
            if workflow_id is not None:
                query = query.where(WorkflowRunModel.workflow_id == workflow_id)
            if start_utc is not None:
                query = query.where(WorkflowRunModel.created_at >= start_utc)
            if end_utc is not None:
                query = query.where(WorkflowRunModel.created_at < end_utc)

            result = await session.execute(query)
            return [
                {
                    "call_type": row.call_type,
                    "is_completed": row.is_completed,
                    "recording_url": row.recording_url,
                    "transcript_url": row.transcript_url,
                    "logs": row.logs or {},
                    "extra": row.extra or {},
                    "disposition": row.disposition,
                    "duration_seconds": row.duration_seconds,
                }
                for row in result.all()
            ]

    async def get_dashboard_runs(
        self,
        organization_id: int,
        start_utc: datetime,
        end_utc: datetime,
    ) -> List[Dict[str, Any]]:
        """Fetch compact per-call fields across every workflow of an organization."""
        voice_modes = (
            *WORKFLOW_RUN_MODES_BY_CHANNEL[WorkflowRunChannel.TELEPHONY.value],
            *WORKFLOW_RUN_MODES_BY_CHANNEL[WorkflowRunChannel.WEB.value],
        )
        async with self.async_session() as session:
            query = (
                select(
                    WorkflowRunModel.id,
                    WorkflowRunModel.workflow_id,
                    WorkflowModel.name.label("workflow_name"),
                    WorkflowRunModel.created_at,
                    WorkflowRunModel.is_completed,
                    WorkflowRunModel.call_type,
                    WorkflowRunModel.mode,
                    WorkflowRunModel.gathered_context["mapped_call_disposition"]
                    .as_string()
                    .label("disposition"),
                    WorkflowRunModel.usage_info["call_duration_seconds"]
                    .as_string()
                    .label("duration_seconds"),
                )
                .select_from(WorkflowRunModel)
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    WorkflowModel.organization_id == organization_id,
                    WorkflowRunModel.mode.in_(voice_modes),
                    WorkflowRunModel.created_at >= start_utc,
                    WorkflowRunModel.created_at < end_utc,
                )
                .order_by(WorkflowRunModel.created_at.desc())
            )
            result = await session.execute(query)
            return [dict(row._mapping) for row in result.all()]

    async def list_recent_phone_calls(
        self, organization_id: int, limit: int = 25
    ) -> List[Dict[str, Any]]:
        """Most recent telephony calls of an organization, newest first."""
        phone_modes = WORKFLOW_RUN_MODES_BY_CHANNEL[WorkflowRunChannel.TELEPHONY.value]
        async with self.async_session() as session:
            result = await session.execute(
                select(
                    WorkflowRunModel.id,
                    WorkflowRunModel.workflow_id,
                    WorkflowModel.name.label("workflow_name"),
                    WorkflowRunModel.created_at,
                    WorkflowRunModel.is_completed,
                    WorkflowRunModel.call_type,
                    WorkflowRunModel.initial_context["called_number"]
                    .as_string()
                    .label("called_number"),
                    WorkflowRunModel.initial_context["caller_number"]
                    .as_string()
                    .label("caller_number"),
                    WorkflowRunModel.initial_context["customer_name"]
                    .as_string()
                    .label("customer_name"),
                    WorkflowRunModel.initial_context["triggered_by"]
                    .as_string()
                    .label("triggered_by"),
                    WorkflowRunModel.gathered_context["mapped_call_disposition"]
                    .as_string()
                    .label("disposition"),
                    WorkflowRunModel.usage_info["call_duration_seconds"]
                    .as_string()
                    .label("duration_seconds"),
                )
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    WorkflowModel.organization_id == organization_id,
                    WorkflowRunModel.mode.in_(phone_modes),
                )
                .order_by(WorkflowRunModel.created_at.desc())
                .limit(limit)
            )
            return [dict(row._mapping) for row in result.all()]

    async def get_workflow_runs_for_daily_report(
        self,
        organization_id: int,
        start_utc: datetime,
        end_utc: datetime,
        workflow_id: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        """
        Optimized method for daily reports - fetches only required JSON fields.
        Uses PostgreSQL JSON operators to extract only needed fields from JSON columns.

        Args:
            organization_id: The organization ID to filter by
            start_utc: Start datetime in UTC
            end_utc: End datetime in UTC
            workflow_id: Optional workflow ID to filter by

        Returns:
            List of dictionaries with report-specific fields
        """
        async with self.async_session() as session:
            # Select only the specific JSON fields needed for daily reports
            # Using PostgreSQL's JSON operators to extract specific fields
            query = (
                select(
                    WorkflowRunModel.id,
                    WorkflowRunModel.workflow_id,
                    WorkflowRunModel.created_at,
                    # Extract only specific fields from JSON columns
                    # Use TRIM and REPLACE to remove any quotes from JSON values
                    func.coalesce(
                        func.replace(
                            func.replace(
                                func.cast(
                                    WorkflowRunModel.gathered_context[
                                        "mapped_call_disposition"
                                    ],
                                    String,
                                ),
                                '"',
                                "",
                            ),
                            "'",
                            "",
                        ),
                        "UNKNOWN",
                    ).label("disposition"),
                    func.coalesce(
                        func.replace(
                            func.replace(
                                func.cast(
                                    WorkflowRunModel.gathered_context[
                                        "customer_phone_number"
                                    ],
                                    String,
                                ),
                                '"',
                                "",
                            ),
                            "'",
                            "",
                        ),
                        func.replace(
                            func.replace(
                                func.cast(
                                    WorkflowRunModel.initial_context["phone_number"],
                                    String,
                                ),
                                '"',
                                "",
                            ),
                            "'",
                            "",
                        ),
                        "",
                    ).label("phone_number"),
                    func.coalesce(
                        func.replace(
                            func.replace(
                                func.cast(
                                    WorkflowRunModel.usage_info[
                                        "call_duration_seconds"
                                    ],
                                    String,
                                ),
                                '"',
                                "",
                            ),
                            "'",
                            "",
                        ),
                        "0",
                    ).label("call_duration_seconds"),
                    WorkflowModel.name.label("workflow_name"),
                )
                .select_from(WorkflowRunModel)
                .join(WorkflowModel, WorkflowRunModel.workflow_id == WorkflowModel.id)
                .where(
                    and_(
                        WorkflowModel.organization_id == organization_id,
                        WorkflowRunModel.created_at >= start_utc,
                        WorkflowRunModel.created_at <= end_utc,
                    )
                )
            )

            if workflow_id is not None:
                query = query.where(WorkflowRunModel.workflow_id == workflow_id)

            result = await session.execute(query)
            rows = result.all()

            return [
                {
                    "id": row.id,
                    "workflow_id": row.workflow_id,
                    "workflow_name": row.workflow_name,
                    "created_at": row.created_at,
                    "gathered_context": {
                        "mapped_call_disposition": row.disposition,
                        "customer_phone_number": row.phone_number,  # Also provide it here for compatibility
                    },
                    "usage_info": {"call_duration_seconds": row.call_duration_seconds},
                    "initial_context": {"phone_number": row.phone_number},
                }
                for row in rows
            ]

    async def get_workflows_for_organization(
        self, organization_id: int
    ) -> List[WorkflowModel]:
        """
        Get all workflows for an organization.

        Args:
            organization_id: The organization ID
        """
        async with self.async_session() as session:
            query = (
                select(WorkflowModel)
                .where(WorkflowModel.organization_id == organization_id)
                .order_by(WorkflowModel.name)
            )

            result = await session.execute(query)
            return result.scalars().all()
