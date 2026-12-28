"""Agentic AI: multi-step automations triggered by calls, leads and documents."""

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.automations.engine import (
    MAX_STEPS,
    STEP_TYPES,
    TRIGGERS,
    call_completed_event,
    contact_event,
    enqueue_automation_run,
)

router = APIRouter(prefix="/automations", tags=["Agentic AI"])
User = Annotated[UserModel, Depends(get_user_with_selected_organization)]


def _org(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


class AutomationInput(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)
    trigger: str
    conditions: dict[str, Any] = Field(default_factory=dict)
    steps: list[dict[str, Any]] = Field(default_factory=list)
    is_active: bool = True

    @field_validator("trigger")
    @classmethod
    def known_trigger(cls, value):
        if value not in TRIGGERS:
            raise ValueError("Unknown trigger.")
        return value

    @field_validator("steps")
    @classmethod
    def valid_steps(cls, steps):
        if not steps:
            raise ValueError("Add at least one step.")
        if len(steps) > MAX_STEPS:
            raise ValueError(f"Use at most {MAX_STEPS} steps.")
        for step in steps:
            if step.get("type") not in STEP_TYPES:
                raise ValueError(f"Unknown step type: {step.get('type')}")
        return steps


class AutomationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    trigger: str | None = None
    conditions: dict[str, Any] | None = None
    steps: list[dict[str, Any]] | None = None
    is_active: bool | None = None

    @field_validator("trigger")
    @classmethod
    def known_trigger(cls, value):
        return value if value is None else AutomationInput.known_trigger(value)

    @field_validator("steps")
    @classmethod
    def valid_steps(cls, value):
        return value if value is None else AutomationInput.valid_steps(value)


class AutomationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str
    trigger: str
    conditions: dict
    steps: list
    is_active: bool
    run_count: int
    last_run_at: datetime | None
    created_at: datetime | None
    updated_at: datetime | None


class AutomationRunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    automation_id: int
    event: dict
    status: str
    next_step: int
    log: list
    error: str | None
    created_at: datetime | None
    finished_at: datetime | None


class TestRunRequest(BaseModel):
    contact_id: int | None = None
    workflow_run_id: int | None = None


async def _validate_references(organization_id: int, data: dict) -> None:
    """Agents referenced by conditions or steps must belong to this workspace."""
    workflow_ids = set()
    if (data.get("conditions") or {}).get("workflow_id"):
        workflow_ids.add(int(data["conditions"]["workflow_id"]))
    for step in data.get("steps") or []:
        if step.get("type") == "start_ai_call":
            if not step.get("workflow_id"):
                raise HTTPException(
                    status_code=422, detail="Choose the agent for the AI call step."
                )
            workflow_ids.add(int(step["workflow_id"]))
        if step.get("type") == "send_webhook" and not str(
            step.get("url") or ""
        ).startswith(("http://", "https://")):
            raise HTTPException(
                status_code=422, detail="Webhook steps need an http(s) URL."
            )
        if (
            step.get("type") == "ai_decision"
            and not (step.get("question") or "").strip()
        ):
            raise HTTPException(
                status_code=422, detail="AI decision steps need a question."
            )
    for workflow_id in workflow_ids:
        if not await db_client.get_workflow(
            workflow_id, organization_id=organization_id
        ):
            raise HTTPException(status_code=404, detail="Agent not found.")


@router.get("/catalog")
async def catalog():
    return {"triggers": TRIGGERS, "step_types": sorted(STEP_TYPES)}


@router.get("", response_model=list[AutomationResponse])
async def list_automations(user: User):
    return await db_client.list_automations(_org(user))


@router.post("", response_model=AutomationResponse, status_code=201)
async def create_automation(request: AutomationInput, user: User):
    organization_id = _org(user)
    data = request.model_dump()
    await _validate_references(organization_id, data)
    return await db_client.create_automation(
        organization_id, {**data, "created_by_user_id": user.id}
    )


@router.patch("/{automation_id}", response_model=AutomationResponse)
async def update_automation(automation_id: int, request: AutomationUpdate, user: User):
    organization_id = _org(user)
    changes = request.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes were provided.")
    await _validate_references(organization_id, changes)
    automation = await db_client.update_automation(
        automation_id, organization_id, changes
    )
    if automation is None:
        raise HTTPException(status_code=404, detail="Automation not found.")
    return automation


@router.delete("/{automation_id}", status_code=204)
async def delete_automation(automation_id: int, user: User):
    if not await db_client.delete_automation(automation_id, _org(user)):
        raise HTTPException(status_code=404, detail="Automation not found.")
    return Response(status_code=204)


@router.get("/summary")
async def automation_summary(user: User):
    return await db_client.automation_run_summary(_org(user))


@router.get("/runs", response_model=list[AutomationRunResponse])
async def list_runs(
    user: User,
    automation_id: int | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    return await db_client.list_automation_runs(
        _org(user), automation_id=automation_id, limit=limit
    )


@router.post("/{automation_id}/test", response_model=AutomationRunResponse)
async def test_automation(automation_id: int, request: TestRunRequest, user: User):
    """Run one automation now against a real lead or call, ignoring conditions."""
    organization_id = _org(user)
    automation = await db_client.get_automation(automation_id, organization_id)
    if automation is None:
        raise HTTPException(status_code=404, detail="Automation not found.")
    event: dict[str, Any]
    if request.workflow_run_id is not None:
        run, run_org = await db_client.get_workflow_run_with_context(
            request.workflow_run_id
        )
        if run is None or run_org != organization_id:
            raise HTTPException(status_code=404, detail="Call not found.")
        event = call_completed_event(run)
    elif request.contact_id is not None:
        contact = await db_client.get_crm_contact(request.contact_id, organization_id)
        if contact is None:
            raise HTTPException(status_code=404, detail="Lead not found.")
        event = {**contact_event(contact), "to_stage": contact.stage}
    else:
        raise HTTPException(
            status_code=422, detail="Pick a lead or a call to test with."
        )

    run = await db_client.create_automation_run(
        organization_id,
        automation.id,
        {**event, "trigger": automation.trigger, "test": True},
    )
    await enqueue_automation_run(run.id)
    return run
