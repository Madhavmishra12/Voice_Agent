"""Public endpoint for the fixed, time-limited Fcoused voice demo."""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from api.services.workflow.public_demo_limiter import (
    DemoBudgetExceeded,
    is_public_demo_enabled,
)
from api.services.workflow.public_demo_service import (
    DEMO_PUBLIC_ORIGIN,
    PublicDemoUnavailable,
    start_public_demo_session,
)

router = APIRouter(prefix="/public/demo", tags=["public-demo"])


class PublicDemoStartRequest(BaseModel):
    language_code: Literal[
        "bn-IN",
        "en-IN",
        "gu-IN",
        "hi-IN",
        "kn-IN",
        "ml-IN",
        "mr-IN",
        "od-IN",
        "pa-IN",
        "ta-IN",
        "te-IN",
    ] = "hi-IN"


class PublicDemoSessionResponse(BaseModel):
    session_token: str
    workflow_id: int
    workflow_run_id: int
    expires_at: datetime
    duration_seconds: int
    turn_enabled: bool
    force_turn_relay: bool
    language_code: str


@router.post("/start", response_model=PublicDemoSessionResponse)
async def start_demo_call(
    request: Request, payload: PublicDemoStartRequest | None = None
) -> PublicDemoSessionResponse:
    """Create a fixed-agent public session after checking the live safety switch."""
    if not await is_public_demo_enabled():
        raise HTTPException(
            status_code=503, detail="The demo is temporarily unavailable"
        )

    origin = request.headers.get("origin", "").rstrip("/")
    if origin != DEMO_PUBLIC_ORIGIN:
        raise HTTPException(status_code=403, detail="Origin is not allowed")

    client_ip = request.client.host if request.client else "unknown"
    try:
        session = await start_public_demo_session(
            ip_address=client_ip,
            user_agent=request.headers.get("user-agent", ""),
            origin=origin,
            language_code=payload.language_code if payload else "hi-IN",
        )
    except DemoBudgetExceeded as exc:
        if exc.scope == "visitor":
            raise HTTPException(
                status_code=429,
                detail="You have reached today's demo-call limit. Please try again tomorrow.",
            ) from exc
        if exc.scope == "daily":
            raise HTTPException(
                status_code=429,
                detail="Today's demo-call capacity has been reached. Please try again tomorrow.",
            ) from exc
        raise HTTPException(
            status_code=503, detail="The demo is temporarily unavailable"
        ) from exc
    except PublicDemoUnavailable as exc:
        # Do not reflect workflow, organization, or origin details on this public API.
        raise HTTPException(
            status_code=503, detail="The demo is temporarily unavailable"
        ) from exc

    return PublicDemoSessionResponse(**session)
