"""Create isolated, short-lived sessions for the public sales demo."""

import os
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

from api.db import db_client
from api.enums import CallType, WorkflowRunMode
from api.services.workflow.initial_context import GREETING_OVERRIDE_CONTEXT_KEY
from api.services.workflow.public_demo_language import (
    DEFAULT_PUBLIC_DEMO_LANGUAGE,
    PUBLIC_DEMO_CONTEXT_KEY,
    PUBLIC_DEMO_LANGUAGE_BY_CODE,
    PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY,
    public_demo_greeting_override,
)
from api.services.workflow.public_demo_limiter import (
    DEMO_CALL_DURATION_SECONDS,
    reserve_demo_call,
)
from api.services.workflow.run_creation import prepare_workflow_run_inputs

DEMO_DURATION_SECONDS = DEMO_CALL_DURATION_SECONDS
_workflow_id_setting = os.getenv("FCUSED_DEMO_WORKFLOW_ID", "").strip()
try:
    DEMO_WORKFLOW_ID: int | None = int(_workflow_id_setting)
except ValueError:
    DEMO_WORKFLOW_ID = None

DEMO_PUBLIC_ORIGIN = os.getenv(
    "FCUSED_DEMO_PUBLIC_ORIGIN", "https://voice.fcoused.com"
).rstrip("/")
DEMO_PUBLIC_HOST = urlsplit(DEMO_PUBLIC_ORIGIN).hostname or "voice.fcoused.com"
DEMO_ALLOWED_DOMAINS = [DEMO_PUBLIC_HOST]


class PublicDemoUnavailable(Exception):
    """The fixed demo workflow is not configured or cannot be started."""


async def _get_demo_embed_token(workflow) -> object:
    if not workflow.organization_id or not workflow.user_id:
        raise PublicDemoUnavailable("Demo workflow has no owner")

    tokens = await db_client.get_embed_tokens_by_workflow(
        workflow.id, workflow.organization_id, active_only=True
    )
    for token in tokens:
        settings = token.settings or {}
        if (
            settings.get("fcoused_demo") is True
            and (token.allowed_domains or []) == DEMO_ALLOWED_DOMAINS
        ):
            return token

    # The internal embed token never leaves the API. The browser receives only
    # the single-use session token returned by start_public_demo_session().
    return await db_client.create_embed_token(
        workflow_id=workflow.id,
        organization_id=workflow.organization_id,
        created_by=workflow.user_id,
        allowed_domains=DEMO_ALLOWED_DOMAINS,
        settings={"fcoused_demo": True, "widgetType": "voice"},
    )


async def start_public_demo_session(
    *,
    ip_address: str,
    user_agent: str,
    origin: str,
    language_code: str = DEFAULT_PUBLIC_DEMO_LANGUAGE,
) -> dict:
    """Reserve demo capacity and create a voice run with a one-minute session."""
    if DEMO_WORKFLOW_ID is None:
        raise PublicDemoUnavailable("Demo workflow is not configured")

    # The page itself is served from voice.fcoused.com, so its same-origin
    # request and WebSocket carry the voice host as Origin. The parent website
    # is authorized to embed the page by the page's frame-ancestors CSP.
    if origin.rstrip("/") != DEMO_PUBLIC_ORIGIN:
        raise PublicDemoUnavailable("Origin is not allowed")
    if language_code not in PUBLIC_DEMO_LANGUAGE_BY_CODE:
        raise PublicDemoUnavailable("Unsupported demo language")

    workflow = await db_client.get_workflow_by_id(DEMO_WORKFLOW_ID)
    if (
        not workflow
        or workflow.status != "active"
        or not workflow.organization_id
        or not workflow.user_id
    ):
        raise PublicDemoUnavailable("Demo agent is unavailable")

    embed_token = await _get_demo_embed_token(workflow)
    await reserve_demo_call(ip_address)

    now = datetime.now(UTC)
    expires_at = now + timedelta(seconds=DEMO_DURATION_SECONDS)
    run_inputs = await prepare_workflow_run_inputs(db_client, workflow)
    initial_context = {
        **run_inputs.initial_context,
        PUBLIC_DEMO_CONTEXT_KEY: True,
        PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY: language_code,
        "provider": WorkflowRunMode.SMALLWEBRTC.value,
        "direction": CallType.INBOUND.value,
    }
    greeting_override = public_demo_greeting_override(initial_context)
    if greeting_override:
        initial_context[GREETING_OVERRIDE_CONTEXT_KEY] = greeting_override

    workflow_run = await db_client.create_workflow_run(
        name=f"Public demo - {now.isoformat()}",
        workflow_id=workflow.id,
        mode=WorkflowRunMode.SMALLWEBRTC.value,
        user_id=workflow.user_id,
        organization_id=workflow.organization_id,
        definition_id=run_inputs.definition_id,
        call_type=CallType.INBOUND,
        initial_context=initial_context,
    )

    session_token = f"emb_session_{secrets.token_urlsafe(32)}"
    await db_client.create_embed_session(
        session_token=session_token,
        embed_token_id=embed_token.id,
        workflow_run_id=workflow_run.id,
        client_ip=ip_address,
        user_agent=user_agent[:500],
        origin=origin[:255],
        expires_at=expires_at,
    )

    from api.constants import ENABLE_COTURN, FORCE_TURN_RELAY, TURN_SECRET

    return {
        "session_token": session_token,
        "workflow_id": workflow.id,
        "workflow_run_id": workflow_run.id,
        "expires_at": expires_at,
        "duration_seconds": DEMO_DURATION_SECONDS,
        "language_code": language_code,
        "turn_enabled": ENABLE_COTURN and bool(TURN_SECRET),
        "force_turn_relay": FORCE_TURN_RELAY,
    }
