import os
import secrets
from datetime import datetime
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.channel_campaigns import (
    inbox,
    providers,
    whatsapp_agent,
    whatsapp_qr,
)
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
    qr_linked = channel == "whatsapp" and whatsapp_qr.is_qr_config(config)
    return ChannelResponse(
        id=spec.id,
        title=spec.title,
        provider="WhatsApp Web, linked by QR (testing)" if qr_linked else spec.provider,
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
    if channel == "bulk_sms" and bool(config.get("sender_id")) != bool(
        config.get("dlt_message_id")
    ):
        raise HTTPException(
            status_code=422,
            detail="For DLT SMS fill in both the sender ID and the template ID, or leave both blank for Quick SMS.",
        )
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
    if channel == "whatsapp":
        existing = await db_client.get_channel_connection(
            _organization_id(user), channel
        )
        if existing and whatsapp_qr.is_qr_config(dict(existing.config or {})):
            try:
                await whatsapp_qr.logout(_organization_id(user))
            except providers.SendError:
                pass  # the bridge is down; the link is dropped below anyway
    if not await db_client.delete_channel_connection(_organization_id(user), channel):
        raise HTTPException(status_code=404, detail="This channel is not connected.")


class ChannelCheckResponse(BaseModel):
    ok: bool
    detail: str


class ChannelTestRequest(BaseModel):
    to: str = Field(min_length=3, max_length=200)
    message: str = Field(default="", max_length=1600)


_CHECKERS = {
    "bulk_sms": providers.check_sms,
    "whatsapp": providers.check_whatsapp,
    "bulk_email": providers.check_email,
}
_TESTABLE = ("bulk_sms", "whatsapp", "bulk_email")


async def _connected_config(organization_id: int, channel: str) -> dict:
    connection = await db_client.get_channel_connection(organization_id, channel)
    config = dict(connection.config or {}) if connection else {}
    if not connection or missing_fields(channel, config):
        raise HTTPException(status_code=400, detail="Connect this channel first.")
    return config


@router.post("/channels/{channel}/check", response_model=ChannelCheckResponse)
async def check_channel_connection(
    channel: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> ChannelCheckResponse:
    """Confirm the saved credentials work, without sending anything."""
    if channel not in _CHECKERS:
        raise HTTPException(
            status_code=400, detail="Use Send test message for this channel."
        )
    config = await _connected_config(_organization_id(user), channel)
    try:
        return ChannelCheckResponse(ok=True, detail=await _CHECKERS[channel](config))
    except providers.SendError as exc:
        return ChannelCheckResponse(ok=False, detail=str(exc))
    except httpx.HTTPError:
        return ChannelCheckResponse(
            ok=False, detail="Could not reach the provider. Try again."
        )


@router.post("/channels/{channel}/test", response_model=ChannelCheckResponse)
async def send_channel_test(
    channel: str,
    request: ChannelTestRequest,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> ChannelCheckResponse:
    """Send one message to a number or email the user typed."""
    if channel not in _TESTABLE:
        raise HTTPException(status_code=400, detail="This channel has no test send.")
    config = await _connected_config(_organization_id(user), channel)
    text = request.message.strip() or "Test message from your Fcoused workspace."
    try:
        if channel == "bulk_sms":
            message_id = await providers.send_sms(config, request.to, text)
            await inbox.record_outbound(
                _organization_id(user),
                channel,
                request.to,
                text,
                sender="human",
                provider_message_id=message_id,
            )
        elif channel == "whatsapp":
            message_id = await providers.send_whatsapp(config, request.to, text, "")
        else:
            message_id = await providers.send_email(
                config, request.to.strip(), "Test email", text
            )
            await inbox.record_outbound(
                _organization_id(user),
                channel,
                request.to,
                text,
                sender="human",
                subject="Test email",
                provider_message_id=message_id,
            )
    except providers.SendError as exc:
        return ChannelCheckResponse(ok=False, detail=str(exc))
    except httpx.HTTPError:
        return ChannelCheckResponse(
            ok=False, detail="Could not reach the provider. Try again."
        )
    except Exception as exc:  # SMTP errors and similar
        return ChannelCheckResponse(ok=False, detail=f"Send failed: {exc}")
    return ChannelCheckResponse(
        ok=True, detail=f"Sent. Provider reference: {message_id or 'n/a'}"
    )


class WhatsAppQRState(BaseModel):
    status: str
    qr: str | None = None
    phone: str | None = None
    error: str | None = None


async def _qr_state(organization_id: int, user_id: int, state: dict) -> WhatsAppQRState:
    """Mirror the bridge's link into the workspace's WhatsApp connection."""
    existing = await db_client.get_channel_connection(organization_id, "whatsapp")
    existing_config = dict(existing.config or {}) if existing else {}
    if state.get("status") == "connected":
        phone = state.get("phone") or ""
        if (
            not whatsapp_qr.is_qr_config(existing_config)
            or existing_config.get("phone") != phone
        ):
            kept = (
                {
                    key: existing_config[key]
                    for key in ("auto_reply", "reply_agent_id", "reply_to")
                    if key in existing_config
                }
                if whatsapp_qr.is_qr_config(existing_config)
                else {}
            )
            await db_client.upsert_channel_connection(
                organization_id,
                "whatsapp",
                display_name=f"WhatsApp Web · +{phone}" if phone else "WhatsApp Web",
                config={
                    **kept,
                    "mode": whatsapp_qr.QR_MODE,
                    "organization_id": str(organization_id),
                    "phone": phone,
                },
                user_id=user_id,
            )
    elif state.get("status") in ("idle", "logged_out") and whatsapp_qr.is_qr_config(
        existing_config
    ):
        await db_client.delete_channel_connection(organization_id, "whatsapp")
    return WhatsAppQRState(
        **{k: state.get(k) for k in ("status", "qr", "phone", "error")}
    )


def _bridge_error(exc: providers.SendError) -> HTTPException:
    return HTTPException(status_code=503 if not exc.permanent else 400, detail=str(exc))


@router.get("/whatsapp-qr", response_model=WhatsAppQRState)
async def whatsapp_qr_status(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> WhatsAppQRState:
    organization_id = _organization_id(user)
    try:
        state = await whatsapp_qr.status(organization_id)
    except providers.SendError as exc:
        raise _bridge_error(exc) from exc
    return await _qr_state(organization_id, user.id, state)


@router.post("/whatsapp-qr/start", response_model=WhatsAppQRState)
async def whatsapp_qr_start(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> WhatsAppQRState:
    """Start linking: the bridge produces a QR code to scan with WhatsApp."""
    organization_id = _organization_id(user)
    try:
        state = await whatsapp_qr.start(organization_id)
    except providers.SendError as exc:
        raise _bridge_error(exc) from exc
    return await _qr_state(organization_id, user.id, state)


# ----- Two-way WhatsApp (QR link) ----------------------------------------------


class InboundWhatsApp(BaseModel):
    organization_id: int
    text: str = Field(max_length=8000)
    model_config = ConfigDict(extra="allow")


@router.post("/whatsapp-qr/inbound", include_in_schema=False)
async def whatsapp_qr_inbound(
    request: InboundWhatsApp,
    background_tasks: BackgroundTasks,
    x_bridge_token: Annotated[str | None, Header()] = None,
) -> dict:
    """Called by the local WhatsApp bridge for each incoming message."""
    expected = os.getenv("WHATSAPP_BRIDGE_TOKEN", "")
    if (
        not expected
        or not x_bridge_token
        or not secrets.compare_digest(x_bridge_token, expected)
    ):
        raise HTTPException(status_code=401, detail="Unauthorized.")
    payload = request.model_dump()
    result = await whatsapp_agent.handle_inbound(request.organization_id, payload)
    if result.get("reply"):
        background_tasks.add_task(
            whatsapp_agent.reply_with_agent,
            request.organization_id,
            result["agent_id"],
            whatsapp_agent.digits(payload.get("from")),
            payload.get("jid"),
        )
    return result


class WhatsAppAgentSettings(BaseModel):
    auto_reply: bool = False
    reply_agent_id: int | None = Field(default=None, gt=0)
    # "leads": only people in Lead Management or already messaged from the app.
    reply_to: Literal["leads", "everyone"] = "leads"


@router.get("/whatsapp/agent-settings", response_model=WhatsAppAgentSettings)
async def get_whatsapp_agent_settings(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> WhatsAppAgentSettings:
    connection = await db_client.get_channel_connection(
        _organization_id(user), "whatsapp"
    )
    config = dict(connection.config or {}) if connection else {}
    return WhatsAppAgentSettings(**whatsapp_agent.settings_from_config(config))


@router.put("/whatsapp/agent-settings", response_model=WhatsAppAgentSettings)
async def save_whatsapp_agent_settings(
    request: WhatsAppAgentSettings,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> WhatsAppAgentSettings:
    try:
        saved = await whatsapp_agent.save_settings(
            _organization_id(user),
            user.id,
            auto_reply=request.auto_reply,
            reply_agent_id=request.reply_agent_id,
            reply_to=request.reply_to,
        )
    except providers.SendError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return WhatsAppAgentSettings(**saved)


class WhatsAppConversation(BaseModel):
    contact_phone: str
    contact_name: str | None = None
    last_message: str
    last_direction: str
    last_sender: str
    last_at: datetime
    messages: int


class WhatsAppMessage(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    direction: str
    sender: str
    body: str
    created_at: datetime


@router.get("/whatsapp/conversations", response_model=list[WhatsAppConversation])
async def list_whatsapp_conversations(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[WhatsAppConversation]:
    rows = await db_client.list_whatsapp_conversations(_organization_id(user))
    return [WhatsAppConversation(**row) for row in rows]


@router.get("/whatsapp/conversations/{phone}", response_model=list[WhatsAppMessage])
async def list_whatsapp_chat(
    phone: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[WhatsAppMessage]:
    messages = await db_client.list_whatsapp_messages(
        _organization_id(user), whatsapp_agent.digits(phone)
    )
    return [WhatsAppMessage.model_validate(message) for message in messages]


class WhatsAppReply(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post(
    "/whatsapp/conversations/{phone}/reply", response_model=list[WhatsAppMessage]
)
async def reply_whatsapp_chat(
    phone: str,
    request: WhatsAppReply,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[WhatsAppMessage]:
    """A teammate replies by hand from the inbox."""
    organization_id = _organization_id(user)
    number = whatsapp_agent.digits(phone)
    connection = await db_client.get_channel_connection(organization_id, "whatsapp")
    if connection is None or not whatsapp_qr.is_qr_config(
        dict(connection.config or {})
    ):
        raise HTTPException(status_code=400, detail="Link WhatsApp by QR code first.")
    jid = await db_client.last_whatsapp_chat_jid(organization_id, number)
    try:
        await whatsapp_agent.send_and_record(
            organization_id, number, request.text.strip(), sender="human", chat_jid=jid
        )
    except providers.SendError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    messages = await db_client.list_whatsapp_messages(organization_id, number)
    return [WhatsAppMessage.model_validate(message) for message in messages]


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


# ----- Email and SMS inbox ------------------------------------------------------


class InboxConversation(BaseModel):
    contact: str
    contact_name: str | None = None
    last_message: str
    last_subject: str | None = None
    last_direction: str
    last_sender: str
    last_at: datetime
    messages: int


class InboxMessage(BaseModel):
    id: int
    direction: str
    sender: str
    subject: str | None = None
    body: str
    created_at: datetime


class InboxStatus(BaseModel):
    connected: bool
    display_name: str | None = None
    replies: bool
    note: str


class InboxReplyRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    # Email only: the subject of a new email. Replies reuse the thread's subject.
    subject: str | None = Field(default=None, max_length=300)


def _inbox_channel(channel: str) -> str:
    if channel not in inbox.INBOX_CHANNELS:
        raise HTTPException(status_code=404, detail="This channel has no inbox.")
    return channel


@router.get("/inbox/{channel}/status", response_model=InboxStatus)
async def get_inbox_status(
    channel: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> InboxStatus:
    channel = _inbox_channel(channel)
    connection = await db_client.get_channel_connection(_organization_id(user), channel)
    config = dict(connection.config or {}) if connection else None
    return InboxStatus(
        connected=connection is not None,
        display_name=connection.display_name if connection else None,
        **inbox.inbox_status(channel, config),
    )


@router.get("/inbox/{channel}/conversations", response_model=list[InboxConversation])
async def list_inbox_conversations(
    channel: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[InboxConversation]:
    channel = _inbox_channel(channel)
    organization_id = _organization_id(user)
    if channel == "bulk_email":
        await inbox.sync_email_replies(organization_id)
    rows = await db_client.list_whatsapp_conversations(organization_id, channel=channel)
    return [InboxConversation(contact=row.pop("contact_phone"), **row) for row in rows]


@router.get(
    "/inbox/{channel}/conversations/{contact}", response_model=list[InboxMessage]
)
async def get_inbox_conversation(
    channel: str,
    contact: str,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[InboxMessage]:
    channel = _inbox_channel(channel)
    messages = await db_client.list_whatsapp_messages(
        _organization_id(user), inbox.contact_key(channel, contact), channel=channel
    )
    return [
        InboxMessage(
            id=m.id,
            direction=m.direction,
            sender=m.sender,
            subject=m.subject,
            body=m.body,
            created_at=m.created_at,
        )
        for m in messages
    ]


@router.post(
    "/inbox/{channel}/conversations/{contact}/reply",
    response_model=list[InboxMessage],
)
async def reply_in_inbox(
    channel: str,
    contact: str,
    request: InboxReplyRequest,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[InboxMessage]:
    channel = _inbox_channel(channel)
    if channel == "bulk_email" and "@" not in contact:
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    try:
        await inbox.send_reply(
            _organization_id(user),
            channel,
            contact,
            request.text.strip(),
            subject=request.subject,
        )
    except providers.SendError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return await get_inbox_conversation(channel, contact, user)
