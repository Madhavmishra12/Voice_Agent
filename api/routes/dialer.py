"""Dialer: place an AI phone call to one number or CRM lead."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.reports.dashboard import _duration, classify_call
from api.services.telephony.outbound_call import OutboundCallError, place_outbound_call

router = APIRouter(prefix="/dialer", tags=["Dialer"])
User = Annotated[UserModel, Depends(get_user_with_selected_organization)]


def _org(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


class DialRequest(BaseModel):
    workflow_id: int
    phone_number: str = Field(min_length=4, max_length=40)
    contact_id: int | None = None
    telephony_configuration_id: int | None = None
    from_phone_number_id: int | None = None


@router.get("/options")
async def dialer_options(user: User):
    """Agents, telephony providers and caller-ID numbers the dialer can use."""
    organization_id = _org(user)
    workflows = await db_client.get_workflows_for_organization(organization_id)
    agents = [
        {"id": w.id, "name": w.name}
        for w in workflows
        if getattr(w.status, "value", w.status) == "active"
    ]
    configs = []
    for config in await db_client.list_telephony_configurations(organization_id):
        if getattr(config, "inactive", False):
            continue
        numbers = await db_client.list_phone_numbers_for_config(config.id)
        configs.append(
            {
                "id": config.id,
                "name": config.name,
                "provider": config.provider,
                "is_default": bool(config.is_default_outbound),
                "phone_numbers": [
                    {"id": n.id, "address": n.address, "label": n.label}
                    for n in numbers
                    if getattr(n, "is_active", True)
                ],
            }
        )
    return {"agents": agents, "telephony_configurations": configs}


@router.post("/call")
async def dial(request: DialRequest, user: User):
    organization_id = _org(user)
    context: dict = {"dialed_by_user_id": user.id}
    if request.contact_id is not None:
        contact = await db_client.get_crm_contact(request.contact_id, organization_id)
        if contact is None:
            raise HTTPException(status_code=404, detail="Lead not found.")
        context.update({"customer_name": contact.name, "crm_contact_id": contact.id})
    if request.telephony_configuration_id is not None:
        configs = await db_client.list_telephony_configurations(organization_id)
        if request.telephony_configuration_id not in {c.id for c in configs}:
            raise HTTPException(status_code=404, detail="Telephony provider not found.")
    try:
        result = await place_outbound_call(
            organization_id=organization_id,
            workflow_id=request.workflow_id,
            phone_number=request.phone_number,
            source="dialer",
            initial_context=context,
            telephony_configuration_id=request.telephony_configuration_id,
            from_phone_number_id=request.from_phone_number_id,
        )
    except OutboundCallError as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail) from e
    return {
        "status": "initiated",
        "workflow_run_id": result.workflow_run_id,
        "workflow_run_name": result.workflow_run_name,
        "workflow_id": request.workflow_id,
    }


@router.get("/history")
async def dial_history(user: User, limit: Annotated[int, Query(ge=1, le=100)] = 25):
    rows = await db_client.list_recent_phone_calls(_org(user), limit=limit)
    history = []
    for row in rows:
        seconds = _duration(row["duration_seconds"])
        inbound = (row["call_type"] or "") == "inbound"
        history.append(
            {
                "run_id": row["id"],
                "workflow_id": row["workflow_id"],
                "agent_name": row["workflow_name"],
                "created_at": row["created_at"].isoformat(),
                "direction": "inbound" if inbound else "outbound",
                "phone": (row["caller_number"] if inbound else row["called_number"])
                or row["called_number"]
                or row["caller_number"],
                "customer_name": row["customer_name"],
                "source": row["triggered_by"] or ("inbound" if inbound else "campaign"),
                "disposition": row["disposition"],
                "duration_seconds": seconds,
                "outcome": classify_call(
                    row["disposition"], bool(row["is_completed"]), seconds
                ),
            }
        )
    return {"calls": history}
