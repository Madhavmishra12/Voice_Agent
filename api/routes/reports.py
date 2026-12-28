from datetime import date, datetime
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user
from api.services.reports import (
    CallAnalyticsService,
    DailyReportService,
    DashboardService,
    LbsFeedbackService,
)

router = APIRouter(prefix="/organizations/reports")


async def _get_vidya_workflow(organization_id: int):
    workflows = await db_client.get_workflows_for_organization(organization_id)
    named_vidya = [
        workflow
        for workflow in workflows
        if workflow.name.strip().casefold() == "vidya"
    ]
    if not named_vidya:
        named_vidya = [
            workflow
            for workflow in workflows
            if workflow.name.strip().casefold().startswith("vidya ")
        ]
    if not named_vidya:
        return None
    return next(
        (
            workflow
            for workflow in named_vidya
            if getattr(workflow.status, "value", workflow.status) == "active"
        ),
        named_vidya[0],
    )


class DailyReportResponse(BaseModel):
    date: str
    timezone: str
    workflow_id: Optional[int]
    metrics: Dict[str, int]
    disposition_distribution: List[Dict[str, Any]]
    call_duration_distribution: List[Dict[str, Any]]


class CallAnalyticsMetrics(BaseModel):
    total_calls: int
    completed_calls: int
    recorded_calls: int
    transcribed_calls: int
    recording_coverage_percent: float
    transcript_coverage_percent: float
    average_duration_seconds: float
    total_talk_time_seconds: float
    calls_with_duration: int
    transfer_count: int


class DispositionAnalyticsItem(BaseModel):
    disposition: str
    count: int
    percentage: float


class DurationAnalyticsItem(BaseModel):
    bucket: str
    range_start: int
    range_end: Optional[int]
    count: int
    percentage: float


class DirectionAnalyticsItem(BaseModel):
    direction: str
    count: int
    percentage: float


class CallAnalyticsResponse(BaseModel):
    start_date: Optional[str]
    end_date: Optional[str]
    timezone: str
    metrics: CallAnalyticsMetrics
    disposition_distribution: List[DispositionAnalyticsItem]
    call_duration_distribution: List[DurationAnalyticsItem]
    direction_distribution: List[DirectionAnalyticsItem]


class LbsFeedbackDashboardResponse(BaseModel):
    workflow_id: int
    workflow_name: str
    start_date: Optional[str]
    end_date: Optional[str]
    timezone: str
    metrics: Dict[str, Any]
    overall_satisfaction: Optional[float]
    overall_score_responses: int
    score_distribution: Dict[str, int]
    dimensions: List[Dict[str, Any]]
    strengths: List[Dict[str, Any]]
    challenges: List[Dict[str, Any]]
    feedback_categories: Dict[str, List[Dict[str, Any]]]
    follow_up_concerns: List[str]
    flagged_cases: List[Dict[str, Any]]
    recommendations: List[Dict[str, Any]]
    breakdowns: List[Dict[str, Any]]
    breakdown_notice: Optional[str]
    recent_calls: List[Dict[str, Any]]


class WorkflowOption(BaseModel):
    id: int
    name: str


class WorkflowRunDetail(BaseModel):
    phone_number: str
    disposition: str
    duration_seconds: float
    workflow_id: int
    run_id: int
    workflow_name: str
    created_at: str


@router.get("/daily", response_model=DailyReportResponse)
async def get_daily_report(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    timezone: str = Query(..., description="IANA timezone (e.g., 'America/New_York')"),
    workflow_id: Optional[int] = Query(
        None, description="Optional workflow ID; Vidya is the only supported workflow"
    ),
    user: UserModel = Depends(get_user),
) -> DailyReportResponse:
    """
    Get the Vidya daily report for the specified date and timezone.
    """
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")
    workflow = await _get_vidya_workflow(user.selected_organization_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail="Vidya workflow not found")
    if workflow_id is not None and workflow_id != workflow.id:
        raise HTTPException(status_code=404, detail="Reports are limited to Vidya")

    # Validate date format
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD"
        )

    report_service = DailyReportService()

    try:
        report = await report_service.get_daily_report(
            organization_id=user.selected_organization_id,
            date=date,
            timezone=timezone,
            workflow_id=workflow.id,
        )
        return DailyReportResponse(**report)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/dashboard")
async def get_dashboard(
    days: int = Query(30, ge=1, le=90, description="Number of days to include"),
    timezone: str = Query("UTC", description="IANA timezone for day boundaries"),
    user: UserModel = Depends(get_user),
) -> Dict[str, Any]:
    """Home dashboard: call metrics, trends and setup status across all agents."""
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")
    try:
        ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid timezone") from None
    return await DashboardService().get_overview(
        organization_id=user.selected_organization_id,
        days=days,
        timezone=timezone,
    )


@router.get("/call-analytics", response_model=CallAnalyticsResponse)
async def get_call_analytics(
    start_date: Optional[date] = Query(
        None, description="Inclusive start date in the selected timezone"
    ),
    end_date: Optional[date] = Query(
        None, description="Inclusive end date in the selected timezone"
    ),
    timezone: str = Query("UTC", description="IANA timezone for date boundaries"),
    user: UserModel = Depends(get_user),
) -> CallAnalyticsResponse:
    """Summarize Vidya voice calls and their saved media artifacts."""
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")
    workflow = await _get_vidya_workflow(user.selected_organization_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail="Vidya workflow not found")
    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=422, detail="start_date must not follow end_date"
        )
    try:
        ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid timezone") from None

    try:
        data = await CallAnalyticsService().get_organization_call_analytics(
            organization_id=user.selected_organization_id,
            workflow_id=workflow.id,
            timezone=timezone,
            start_date=start_date,
            end_date=end_date,
        )
        return CallAnalyticsResponse(**data)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/lbs-feedback", response_model=LbsFeedbackDashboardResponse)
async def get_lbs_feedback_dashboard(
    start_date: Optional[date] = Query(
        None, description="Inclusive start date in the selected timezone"
    ),
    end_date: Optional[date] = Query(
        None, description="Inclusive end date in the selected timezone"
    ),
    timezone: str = Query(
        "Asia/Kolkata", description="IANA timezone for date boundaries"
    ),
    user: UserModel = Depends(get_user),
) -> LbsFeedbackDashboardResponse:
    """Return the LBS feedback report for the Vidya workflow in this organization."""
    organization_id = user.selected_organization_id
    if not organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")
    if start_date and end_date and start_date > end_date:
        raise HTTPException(
            status_code=422, detail="start_date must not follow end_date"
        )
    try:
        ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid timezone") from None

    workflow = await _get_vidya_workflow(organization_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail="Vidya workflow not found")

    try:
        report = await LbsFeedbackService().get_dashboard(
            organization_id=organization_id,
            workflow_id=workflow.id,
            workflow_name=workflow.name,
            timezone=timezone,
            start_date=start_date,
            end_date=end_date,
        )
        return LbsFeedbackDashboardResponse(**report)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=500, detail="Could not load LBS feedback dashboard"
        ) from e


@router.get("/workflows", response_model=List[WorkflowOption])
async def get_workflow_options(
    user: UserModel = Depends(get_user),
) -> List[WorkflowOption]:
    """
    Get the Vidya workflow available to the user's organization.
    """
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")

    workflow = await _get_vidya_workflow(user.selected_organization_id)
    return [WorkflowOption(id=workflow.id, name=workflow.name)] if workflow else []


@router.get("/daily/runs", response_model=List[WorkflowRunDetail])
async def get_daily_runs_detail(
    date: str = Query(..., description="Date in YYYY-MM-DD format"),
    timezone: str = Query(..., description="IANA timezone (e.g., 'America/New_York')"),
    workflow_id: Optional[int] = Query(
        None, description="Optional workflow ID; Vidya is the only supported workflow"
    ),
    user: UserModel = Depends(get_user),
) -> List[WorkflowRunDetail]:
    """
    Get detailed workflow runs for the specified date.
    Used for CSV export functionality.
    """
    if not user.selected_organization_id:
        raise HTTPException(status_code=400, detail="No organization selected")
    workflow = await _get_vidya_workflow(user.selected_organization_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail="Vidya workflow not found")
    if workflow_id is not None and workflow_id != workflow.id:
        raise HTTPException(status_code=404, detail="Reports are limited to Vidya")

    # Validate date format
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(
            status_code=400, detail="Invalid date format. Use YYYY-MM-DD"
        )

    report_service = DailyReportService()

    try:
        runs = await report_service.get_daily_runs_detail(
            organization_id=user.selected_organization_id,
            date=date,
            timezone=timezone,
            workflow_id=workflow.id,
        )
        return [WorkflowRunDetail(**run) for run in runs]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
