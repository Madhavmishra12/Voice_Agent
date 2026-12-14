from __future__ import annotations

import asyncio
import json
import os
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp
from loguru import logger

from api.db import db_client
from api.services.integrations.base import IntegrationCompletionContext

CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events"

_NUMBER_WORDS = {
    "one": 1,
    "a": 1,
    "an": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "एक": 1,
    "आधा": 0.5,
    "आधे": 0.5,
    "दो": 2,
    "तीन": 3,
    "चार": 4,
    "पांच": 5,
    "पाँच": 5,
    "छह": 6,
    "सात": 7,
    "आठ": 8,
    "नौ": 9,
    "दस": 10,
}
_AMOUNT = (
    r"(?P<amount>\d+(?:[.,]\d+)?|one|a|an|two|three|four|five|six|seven|"
    r"eight|nine|ten|आधा|आधे|एक|दो|तीन|चार|"
    r"पांच|पाँच|छह|सात|आठ|नौ|दस)"
)
_TIME_UNIT = (
    r"(?P<unit>seconds?|secs?|minutes?|mins?|hours?|hrs?|"
    r"दिन|घंटे|घंटा|मिनट|सेकंड)"
)
_RELATIVE_TIME_PATTERNS = (
    re.compile(rf"\b(?:in|after|within)\s+{_AMOUNT}\s*{_TIME_UNIT}\b", re.IGNORECASE),
    re.compile(
        rf"\b{_AMOUNT}\s*{_TIME_UNIT}"
        r"(?:\s*(?:later|from now|after|के\s+बाद|बाद|में|मे))?"
        r"\b",
        re.IGNORECASE,
    ),
)
_CALLBACK_INTENT_PHRASES = (
    "callback",
    "call me",
    "call us",
    "call back",
    "call again",
    "call later",
    "give me a call",
    "phone me",
    "मुझे कॉल",
    "मुझे फोन",
    "वापस कॉल",
    "वापस फोन",
    "दोबारा फोन",
    "फिर से फोन",
    "बाद में फोन",
    "बाद में कॉल",
)
_CALLBACK_NEGATIONS = (
    "don't call",
    "do not call",
    "stop calling",
    "मत कॉल",
    "मत फोन",
    "फोन मत",
    "कॉल मत",
)


def _variables(context: IntegrationCompletionContext) -> dict[str, Any]:
    gathered = context.workflow_run.gathered_context or {}
    extracted = gathered.get("extracted_variables")
    return {
        **(extracted if isinstance(extracted, dict) else {}),
        **gathered,
    }


def _is_requested(value: Any) -> bool:
    return value is True or (isinstance(value, str) and value.strip().lower() == "true")


def _callback_datetime(value: Any, timezone_name: str) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        timezone = ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("invalid_callback_timezone")
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone)
    return parsed.astimezone(UTC)


def _callback_messages(context: IntegrationCompletionContext) -> list[str]:
    logs = getattr(context.workflow_run, "logs", None) or {}
    events = logs.get("conversation") if isinstance(logs, dict) else None
    messages: list[str] = []
    for event in events if isinstance(events, list) else []:
        if not isinstance(event, dict):
            continue
        role = str(event.get("role") or event.get("speaker") or "").lower()
        if role not in {"user", "caller", "human", "customer"}:
            continue
        content = (
            event.get("content") or event.get("text") or event.get("message") or ""
        )
        if isinstance(content, dict):
            content = content.get("text") or content.get("content") or ""
        if isinstance(content, list):
            content = " ".join(
                str(part.get("text") or "") if isinstance(part, dict) else str(part)
                for part in content
            )
        if isinstance(content, str) and content.strip():
            messages.append(content.strip())
    return messages


def _explicit_callback_request(texts: list[str]) -> bool:
    for text in texts:
        normalized = text.lower()
        if any(phrase in normalized for phrase in _CALLBACK_NEGATIONS):
            continue
        if any(phrase in normalized for phrase in _CALLBACK_INTENT_PHRASES) or (
            re.search(r"\b(?:call|phone)\s+(?:in|after)\b", normalized)
            or re.search(r"(?:मुझे|हमें).{0,24}(?:कॉल|फोन)", normalized)
            or re.search(
                r"(?:कॉल|फोन).{0,24}(?:करिए|कीजिए|करना|करो|दीजिए)",
                normalized,
            )
        ):
            return True
    return False


def _amount(value: str) -> float | None:
    normalized = (
        value.strip().lower().translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    )
    if normalized in _NUMBER_WORDS:
        return _NUMBER_WORDS[normalized]
    try:
        parsed = float(normalized.replace(",", "."))
    except ValueError:
        return None
    return parsed if parsed > 0 else None


def _relative_callback_datetime(
    texts: list[str], timezone_name: str, *, now: datetime | None = None
) -> datetime | None:
    timezone = ZoneInfo(timezone_name)
    reference = (now or datetime.now(timezone)).astimezone(timezone)
    for text in texts:
        normalized = text.lower()
        for pattern in _RELATIVE_TIME_PATTERNS:
            match = pattern.search(normalized)
            if not match:
                continue
            amount = _amount(match.group("amount"))
            if amount is None:
                continue
            unit = match.group("unit").lower()
            if unit.startswith(("second", "sec", "सेकंड")):
                delta = timedelta(seconds=amount)
            elif unit.startswith(("minute", "min", "मिनट")):
                delta = timedelta(minutes=amount)
            elif unit.startswith(("hour", "hr", "घंट")):
                delta = timedelta(hours=amount)
            else:
                delta = timedelta(days=amount)
            if delta.total_seconds() > 0:
                return (reference + delta).astimezone(UTC)
    return None


def _phone_number(context: IntegrationCompletionContext) -> str | None:
    initial = context.workflow_run.initial_context or {}
    direction = initial.get("direction") or getattr(
        context.workflow_run.call_type, "value", context.workflow_run.call_type
    )
    if str(direction).lower() == "inbound":
        candidates = (initial.get("caller_number"), initial.get("phone_number"))
    else:
        candidates = (initial.get("called_number"), initial.get("phone_number"))
    candidates += (initial.get("caller_number"), initial.get("called_number"))
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
    return None


def _service_account_credentials():
    from google.oauth2 import service_account

    info = os.getenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON")
    path = os.getenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_FILE")
    if info:
        service_account_info = json.loads(info)
        credentials = service_account.Credentials.from_service_account_info(
            service_account_info,
            scopes=[CALENDAR_SCOPE],
        )
    elif path:
        credentials = service_account.Credentials.from_service_account_file(
            path,
            scopes=[CALENDAR_SCOPE],
        )
    else:
        return None
    return credentials


def _refresh_access_token(credentials) -> str:
    from google.auth.transport.requests import Request

    credentials.refresh(Request())
    if not credentials.token:
        raise RuntimeError("google_calendar_auth_failed")
    return credentials.token


async def _google_calendar_event(
    *,
    calendar_id: str,
    event_id: str,
    workflow_run_id: int,
    summary: str,
    description: str,
    start: datetime,
    end: datetime,
    timezone_name: str,
) -> dict[str, Any]:
    credentials = await asyncio.to_thread(_service_account_credentials)
    if credentials is None:
        raise RuntimeError("google_calendar_credentials_missing")
    access_token = await asyncio.to_thread(_refresh_access_token, credentials)
    encoded_calendar_id = quote(calendar_id, safe="")
    url = (
        f"https://www.googleapis.com/calendar/v3/calendars/{encoded_calendar_id}/events"
    )
    payload = {
        "id": event_id,
        "summary": summary,
        "description": description,
        "start": {
            "dateTime": start.astimezone(ZoneInfo(timezone_name)).isoformat(),
            "timeZone": timezone_name,
        },
        "end": {
            "dateTime": end.astimezone(ZoneInfo(timezone_name)).isoformat(),
            "timeZone": timezone_name,
        },
        "extendedProperties": {
            "private": {"dograhWorkflowRunId": str(workflow_run_id)}
        },
    }
    headers = {"Authorization": f"Bearer {access_token}"}
    timeout = aiohttp.ClientTimeout(total=20)
    async with aiohttp.ClientSession(timeout=timeout) as session:
        async with session.post(url, json=payload, headers=headers) as response:
            if response.status in (200, 201):
                return await response.json()
            if response.status != 409:
                logger.warning(
                    f"Google Calendar event creation failed with HTTP {response.status}"
                )
                raise RuntimeError(f"google_calendar_http_{response.status}")
        # A deterministic event id makes retries safe after an interrupted
        # post-call task. Read the existing event instead of creating a copy.
        async with session.get(
            f"{url}/{quote(event_id, safe='')}", headers=headers
        ) as response:
            if response.status == 200:
                return await response.json()
            logger.warning(
                f"Google Calendar idempotency lookup failed with HTTP {response.status}"
            )
            raise RuntimeError(f"google_calendar_http_{response.status}")


async def _schedule_one_callback(
    node_data,
    context: IntegrationCompletionContext,
) -> dict[str, Any] | None:
    variables = _variables(context)
    caller_messages = _callback_messages(context)
    preferred_time = variables.get("callback_preferred_time")
    callback_requested = _is_requested(
        variables.get("callback_requested")
    ) or _explicit_callback_request(caller_messages)
    if not callback_requested:
        return None

    timezone_name = (
        variables.get("callback_timezone")
        if isinstance(variables.get("callback_timezone"), str)
        else node_data.timezone
    )
    if not timezone_name or not timezone_name.strip():
        timezone_name = node_data.timezone
    timezone_name = timezone_name.strip()
    try:
        ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError):
        return {"status": "needs_manual_review", "reason": "invalid_timezone"}

    relative_phrases = (
        [preferred_time] if isinstance(preferred_time, str) else []
    ) + caller_messages
    # Relative phrases are authoritative and must be measured from call
    # completion time. The extracted absolute timestamp can be stale because
    # extraction runs asynchronously after the caller said "in five minutes".
    scheduled_for = _relative_callback_datetime(relative_phrases, timezone_name)
    if scheduled_for is None:
        scheduled_for = _callback_datetime(
            variables.get("callback_datetime_ist"), timezone_name
        )
    if scheduled_for is None:
        return {
            "status": "needs_manual_review",
            "reason": "callback_time_not_understood_or_confirmed",
            "parent_preference": preferred_time,
        }
    if scheduled_for <= datetime.now(UTC) + timedelta(seconds=10):
        return {
            "status": "needs_manual_review",
            "reason": "callback_time_is_not_in_the_future",
            "parent_preference": variables.get("callback_preferred_time"),
        }

    phone_number = _phone_number(context)
    if not phone_number:
        return {"status": "needs_manual_review", "reason": "parent_phone_missing"}

    calendar_id = os.getenv("GOOGLE_CALENDAR_ID")
    credentials_present = bool(
        os.getenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON")
        or os.getenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_FILE")
    )
    calendar_connected = bool(calendar_id and credentials_present)

    run = context.workflow_run
    # Google Calendar custom IDs must be 5–1024 characters. The old compact
    # ``cb{run.id:x}`` form was only four characters for early run IDs, causing
    # events.insert to return HTTP 400 and preventing the callback campaign
    # from ever being created. Keep this stable per run while padding it to a
    # valid base32hex-compatible ID.
    event_id = None
    parent_name = variables.get("parent_name") or "Parent"
    student = variables.get("student_name_or_id")
    description_lines = [
        f"Parent: {parent_name}",
        f"Phone: {phone_number}",
        f"Source call run: {run.id}",
    ]
    if student:
        description_lines.insert(1, f"Student: {student}")
    suggestion = variables.get("improvement_suggestion")
    if suggestion:
        description_lines.append(f"Feedback note: {suggestion}")

    event: dict[str, Any] = {}
    if calendar_connected:
        assert calendar_id is not None
        event_id = f"cb{run.id:08x}"
        event = await _google_calendar_event(
            calendar_id=calendar_id,
            event_id=event_id,
            workflow_run_id=run.id,
            summary=f"LBS parent callback with Vidya — {parent_name}",
            description="\n".join(description_lines),
            start=scheduled_for,
            end=scheduled_for + timedelta(minutes=node_data.event_duration_minutes),
            timezone_name=timezone_name,
        )

    callback_context = {
        key: variables[key]
        for key in (
            "parent_name",
            "student_name_or_id",
            "preferred_language",
            "callback_preferred_time",
            "callback_datetime_ist",
            "callback_timezone",
        )
        if variables.get(key) not in (None, "")
    }
    campaign_id, created = await db_client.create_parent_callback_campaign_once(
        workflow_run_id=context.workflow_run_id,
        organization_id=context.organization_id,
        phone_number=phone_number,
        scheduled_for=scheduled_for,
        context_variables=callback_context,
        calendar_event_id=event_id,
        calendar_event_url=event.get("htmlLink"),
        timezone=timezone_name,
    )
    from api.services.campaign.runner import campaign_runner_service
    from api.tasks.arq import enqueue_job
    from api.tasks.function_names import FunctionNames

    campaign = await db_client.get_campaign_by_id(campaign_id)
    if campaign and campaign.state == "created":
        await campaign_runner_service.start_campaign(campaign_id)
    # Dispatch at the confirmed time, with the campaign orchestrator's regular
    # scan as recovery if Redis loses this delayed job.
    await enqueue_job(
        FunctionNames.PROCESS_CAMPAIGN_BATCH,
        campaign_id,
        1,
        _job_id=f"vidya-parent-callback-{run.id}",
        _defer_until=scheduled_for,
    )

    return {
        "status": "scheduled",
        "scheduled_for": scheduled_for.isoformat(),
        "timezone": timezone_name,
        "calendar_event_id": event_id,
        "calendar_event_url": event.get("htmlLink"),
        "callback_campaign_id": campaign_id,
        "created": created,
    }


async def run_completion(
    nodes: list[dict[str, Any]],
    context: IntegrationCompletionContext,
) -> dict[str, Any]:
    results: dict[str, Any] = {}
    for node in nodes:
        node_id = node.get("id", "unknown")
        try:
            from .node import GoogleCalendarCallbackNodeData

            node_data = GoogleCalendarCallbackNodeData.model_validate(
                node.get("data", {})
            )
        except Exception as exc:
            logger.warning(
                f"Google Calendar callback node #{node_id} failed validation: {type(exc).__name__}"
            )
            results[f"google_calendar_callback_{node_id}"] = {
                "status": "failed",
                "reason": "invalid_node_configuration",
            }
            continue
        if not node_data.callback_enabled:
            continue
        try:
            outcome = await _schedule_one_callback(node_data, context)
        except Exception as exc:
            # Keep secrets, authorization headers and PII out of logs and run
            # annotations. The operator can see the recoverable outcome code.
            reason = (
                str(exc)
                if str(exc).startswith("google_calendar_")
                else "integration_error"
            )
            logger.warning(
                f"Google Calendar callback for workflow run {context.workflow_run_id} failed: {type(exc).__name__}"
            )
            outcome = {"status": "failed", "reason": reason}
        if outcome:
            results[f"google_calendar_callback_{node_id}"] = outcome
    return results
