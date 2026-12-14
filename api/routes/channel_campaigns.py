from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.channel_campaigns.channels import (
    ALL_CHANNELS,
    CHANNEL_SPECS,
    CONNECTABLE_CHANNELS,
    masked_config,
    merge_config,
    missing_fields,
)
from api.services.channel_campaigns.runner import (
    CampaignError,
    export_voice_audience,
    launch_campaign,
)
from api.tasks.arq import enqueue_job
from api.tasks.function_names import FunctionNames

router = APIRouter(prefix="/channel-campaigns", tags=["Channel campaigns"])

Objective = Literal[
    "lead_generation", "follow_up", "appointments", "promotion", "re_engagement"
]
Audience = Literal["all_leads", "crm_stage"]
TIME_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"
DATE_PATTERN = r"^\d{4}-\d{2}-\d{2}$"


def _organization_id(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


# ----- Connections --------------------------------------------------------------


class ChannelFieldResponse(BaseModel):
    key: str
    label: str
    secret: bool
    required: bool
    placeholder: str
    help: str


class ChannelResponse(BaseModel):
    id: str
    title: str
    provider: str
    fields: list[ChannelFieldResponse]
    connected: bool
    display_name: str = ""
    config: dict[str, str] = Field(default_factory=dict)
    missing: list[str] = Field(default_factory=list)


class ConnectionUpdate(BaseModel):
    display_name: str = Field(default="", max_length=200)
    config: dict[str, str]


def _channel_response(channel: str, connection) -> ChannelResponse:
    spec = CHANNEL_SPECS[channel]
    config = dict(connection.config or {}) if connection else {}
    return ChannelResponse(
        id=spec.id,
        title=spec.title,
        provider=spec.provider,
        fields=[ChannelFieldResponse(**item.__dict__) for item in spec.fields],
        connected=connection is not None and not missing_fields(channel, config),
        display_name=connection.display_name if connection else "",
        config=masked_config(channel, config) if connection else {},
        missing=missing_fields(channel, config) if connection else [],
    )


@router.get("/channels", response_model=list[ChannelResponse])
async def list_channels(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[ChannelResponse]:
    connections = {
        connection.channel: connection
        for connection in await db_client.list_channel_connections(
            _organization_id(user)
        )
    }
    return [
        _channel_response(channel, connections.get(channel))
        for channel in CONNECTABLE_CHANNELS
    ]


@router.put("/channels/{channel}", response_model=ChannelResponse)
async def save_channel_connection(
    channel: str,
    request: ConnectionUpdate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> ChannelResponse:
    if channel not in CONNECTABLE_CHANNELS:
        raise HTTPException(status_code=404, detail="Unknown channel.")
    organization_id = _organization_id(user)
    existing = await db_client.get_channel_connection(organization_id, channel)
    config = merge_config(
        channel, dict(existing.config or {}) if existing else {}, request.config
    )
    missing = missing_fields(channel, config)
    if missing:
        raise HTTPException(status_code=422, detail=f"Fill in: {', '.join(missing)}.")
    if channel == "bulk_email":
        if "@" not in config["from_email"]:
            raise HTTPException(status_code=422, detail="Enter a valid from email.")
        if not config["port"].isdigit():
            raise HTTPException(
                status_code=422, detail="The SMTP port must be a number."
            )
    connection = await db_client.upsert_channel_connection(
        organization_id,
        channel,
        display_name=request.display_name.strip(),
        config=config,
        user_id=user.id,
    )
    return _channel_response(channel, connection)


@router.delete("/channels/{channel}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_channel_connection(
    channel: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> None:
    if not await db_client.delete_channel_connection(_organization_id(user), channel):
        raise HTTPException(status_code=404, detail="This channel is not connected.")


# ----- Campaigns ----------------------------------------------------------------


class CampaignFields(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    objective: Objective = "lead_generation"
    channels: list[str] = Field(min_length=1)
    audience: Audience = "all_leads"
    audience_stage: str | None = Field(default=None, max_length=60)
    message: str = Field(default="", max_length=4000)
    email_subject: str = Field(default="", max_length=200)
    image_url: str | None = Field(default=None, max_length=1000)
    start_date: str | None = Field(default=None, pattern=DATE_PATTERN)
    window_start: str = Field(default="10:00", pattern=TIME_PATTERN)
    window_end: str = Field(default="19:00", pattern=TIME_PATTERN)
    timezone: str = Field(default="Asia/Kolkata", max_length=64)
    daily_limit: int = Field(default=100, ge=1, le=10000)
    workflow_id: int | None = Field(default=None, gt=0)

    @field_validator("name", "message", "email_subject")
    @classmethod
    def trim(cls, value: str) -> str:
        return value.strip()

    @field_validator("image_url", "audience_stage", "start_date", mode="before")
    @classmethod
    def blank_to_none(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value.strip() if isinstance(value, str) else value

    @field_validator("channels")
    @classmethod
    def known_channels(cls, value: list[str]) -> list[str]:
        unknown = [channel for channel in value if channel not in ALL_CHANNELS]
        if unknown:
            raise ValueError(f"Unknown channel: {', '.join(unknown)}")
        return list(dict.fromkeys(value))


class CampaignCreate(CampaignFields):
    source: Literal["manual", "onboarding"] = "manual"
    contact_file: dict | None = None


class CampaignUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    objective: Objective | None = None
    channels: list[str] | None = Field(default=None, min_length=1)
    audience: Audience | None = None
    audience_stage: str | None = Field(default=None, max_length=60)
    message: str | None = Field(default=None, max_length=4000)
    email_subject: str | None = Field(default=None, max_length=200)
    image_url: str | None = Field(default=None, max_length=1000)
    start_date: str | None = Field(default=None, pattern=DATE_PATTERN)
    window_start: str | None = Field(default=None, pattern=TIME_PATTERN)
    window_end: str | None = Field(default=None, pattern=TIME_PATTERN)
    timezone: str | None = Field(default=None, max_length=64)
    daily_limit: int | None = Field(default=None, ge=1, le=10000)
    workflow_id: int | None = Field(default=None, gt=0)

    _trim = field_validator("name", "message", "email_subject")(
        CampaignFields.trim.__func__
    )
    _blank = field_validator(
        "image_url", "audience_stage", "start_date", mode="before"
    )(CampaignFields.blank_to_none.__func__)
    _channels = field_validator("channels")(CampaignFields.known_channels.__func__)


class CampaignResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    objective: str
    channels: list[str]
    audience: str
    audience_stage: str | None
    message: str
    email_subject: str
    image_url: str | None
    start_date: str | None
    window_start: str
    window_end: str
    timezone: str
    daily_limit: int
    workflow_id: int | None
    status: str
    source: str
    last_error: str | None
    launched_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    stats: dict[str, dict[str, int]] = Field(default_factory=dict)


class DeliveryResponse(BaseModel):
    id: int
    channel: str
    contact_id: int | None
    contact_name: str | None
    recipient: str | None
    status: str
    provider_message_id: str | None
    error: str | None
    sent_at: datetime | None


async def _response(campaign) -> CampaignResponse:
    return CampaignResponse.model_validate(campaign).model_copy(
        update={"stats": await db_client.get_channel_delivery_stats(campaign.id)}
    )


async def _validated_fields(organization_id: int, fields: dict) -> dict:
    """Org-scope checks for referenced records; returns fields ready to save."""
    workflow_id = fields.get("workflow_id")
    if workflow_id is not None:
        workflow = await db_client.get_workflow(
            workflow_id, organization_id=organization_id
        )
        if workflow is None:
            raise HTTPException(status_code=404, detail="Voice agent not found.")
    if fields.get("audience") == "crm_stage" and not fields.get("audience_stage"):
        raise HTTPException(
            status_code=422, detail="Choose a funnel stage for this audience."
        )
    return fields


async def _get_campaign(campaign_id: int, organization_id: int):
    campaign = await db_client.get_channel_campaign(campaign_id, organization_id)
    if campaign is None:
        raise HTTPException(status_code=404, detail="Campaign not found.")
    return campaign


@router.get("", response_model=list[CampaignResponse])
async def list_campaigns(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[CampaignResponse]:
    return [
        await _response(campaign)
        for campaign in await db_client.list_channel_campaigns(_organization_id(user))
    ]


@router.post("", response_model=CampaignResponse, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    request: CampaignCreate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CampaignResponse:
    organization_id = _organization_id(user)
    fields = await _validated_fields(organization_id, request.model_dump())
    contact_file = fields.pop("contact_file", None)
    if contact_file is not None:
        file_key = str(contact_file.get("file_key") or "")
        if not file_key.startswith(f"campaigns/{organization_id}/"):
            raise HTTPException(
                status_code=403, detail="That contact file is not in this workspace."
            )
        fields["contact_file"] = {
            "file_key": file_key,
            "file_name": str(contact_file.get("file_name") or "Contact list"),
            "source_type": "xlsx"
            if contact_file.get("source_type") == "xlsx"
            else "csv",
        }
    campaign = await db_client.create_channel_campaign(
        organization_id, user.id, **fields
    )
    return await _response(campaign)


@router.get("/{campaign_id}", response_model=CampaignResponse)
async def get_campaign(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CampaignResponse:
    return await _response(await _get_campaign(campaign_id, _organization_id(user)))


@router.patch("/{campaign_id}", response_model=CampaignResponse)
async def update_campaign(
    campaign_id: int,
    request: CampaignUpdate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CampaignResponse:
    organization_id = _organization_id(user)
    campaign = await _get_campaign(campaign_id, organization_id)
    if campaign.status == "running":
        raise HTTPException(
            status_code=409, detail="Pause the campaign before editing it."
        )
    changes = request.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes were provided.")
    merged = {
        "audience": changes.get("audience", campaign.audience),
        "audience_stage": changes.get("audience_stage", campaign.audience_stage),
        "workflow_id": changes.get("workflow_id"),
    }
    await _validated_fields(organization_id, merged)
    updated = await db_client.update_channel_campaign(
        campaign_id, organization_id, **changes
    )
    return await _response(updated)


@router.delete("/{campaign_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_campaign(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> None:
    organization_id = _organization_id(user)
    campaign = await _get_campaign(campaign_id, organization_id)
    if campaign.status == "running":
        raise HTTPException(
            status_code=409, detail="Pause the campaign before deleting it."
        )
    await db_client.delete_channel_campaign(campaign_id, organization_id)


@router.post("/{campaign_id}/launch", response_model=CampaignResponse)
async def launch(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CampaignResponse:
    organization_id = _organization_id(user)
    campaign = await _get_campaign(campaign_id, organization_id)
    try:
        await launch_campaign(campaign)
    except CampaignError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    await enqueue_job(
        FunctionNames.PROCESS_CHANNEL_CAMPAIGN, campaign_id, organization_id
    )
    return await _response(await _get_campaign(campaign_id, organization_id))


@router.post("/{campaign_id}/pause", response_model=CampaignResponse)
async def pause(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CampaignResponse:
    organization_id = _organization_id(user)
    campaign = await _get_campaign(campaign_id, organization_id)
    if campaign.status != "running":
        raise HTTPException(
            status_code=409, detail="Only running campaigns can be paused."
        )
    updated = await db_client.update_channel_campaign(
        campaign_id, organization_id, status="paused"
    )
    return await _response(updated)


@router.get("/{campaign_id}/deliveries", response_model=list[DeliveryResponse])
async def list_deliveries(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[DeliveryResponse]:
    organization_id = _organization_id(user)
    await _get_campaign(campaign_id, organization_id)
    rows = await db_client.list_channel_deliveries(campaign_id, organization_id)
    return [
        DeliveryResponse(
            id=delivery.id,
            channel=delivery.channel,
            contact_id=delivery.contact_id,
            contact_name=name,
            recipient=delivery.recipient,
            status=delivery.status,
            provider_message_id=delivery.provider_message_id,
            error=delivery.error,
            sent_at=delivery.sent_at,
        )
        for delivery, name in rows
    ]


class VoiceSourceResponse(BaseModel):
    workflow_id: int | None
    campaign_name: str
    contact_file: dict


@router.post("/{campaign_id}/voice-source", response_model=VoiceSourceResponse)
async def voice_source(
    campaign_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> VoiceSourceResponse:
    """Prepare the call list so the voice campaign screen can start calls."""
    organization_id = _organization_id(user)
    campaign = await _get_campaign(campaign_id, organization_id)
    if "voice_call" not in campaign.channels:
        raise HTTPException(
            status_code=422, detail="This campaign does not use voice calls."
        )
    try:
        contact_file = await export_voice_audience(campaign)
    except CampaignError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return VoiceSourceResponse(
        workflow_id=campaign.workflow_id,
        campaign_name=campaign.name,
        contact_file=contact_file,
    )
