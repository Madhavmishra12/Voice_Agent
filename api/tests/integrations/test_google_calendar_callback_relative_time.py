from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import pytest

from api.services.campaign.runner import campaign_runner_service
from api.services.integrations.base import IntegrationCompletionContext
from api.services.integrations.google_calendar_callback.completion import (
    _explicit_callback_request,
    _relative_callback_datetime,
    _schedule_one_callback,
)
from api.services.integrations.google_calendar_callback.node import (
    GoogleCalendarCallbackNodeData,
)
from api.tasks import arq


@pytest.mark.parametrize(
    "text",
    [
        "Please call me in five minutes.",
        "Please call in 2 min.",
        "The callback should be in 5 minutes.",
        "मुझे पाँच मिनट बाद फोन कीजिए।",
    ],
)
def test_explicit_callback_requests_are_recognized(text):
    assert _explicit_callback_request([text])


def test_callback_request_within_five_minutes_uses_indian_standard_time():
    now = datetime(2026, 11, 27, 12, 0, tzinfo=ZoneInfo("Asia/Kolkata"))

    scheduled_for = _relative_callback_datetime(
        ["Please call me in 5 minutes."], "Asia/Kolkata", now=now
    )

    assert scheduled_for is not None
    assert scheduled_for.astimezone(ZoneInfo("Asia/Kolkata")) == datetime(
        2026, 11, 27, 12, 5, tzinfo=ZoneInfo("Asia/Kolkata")
    )


@pytest.mark.parametrize(
    ("text", "delta"),
    [
        ("Call me in 2 min.", timedelta(minutes=2)),
        ("Call me in 5 minutes.", timedelta(minutes=5)),
        ("Call me in 1 hour.", timedelta(hours=1)),
        ("मुझे 1 घंटे बाद कॉल करें।", timedelta(hours=1)),
    ],
)
def test_relative_callback_units_are_measured_from_current_time(text, delta):
    now = datetime(2026, 11, 27, 12, 0, tzinfo=ZoneInfo("Asia/Kolkata"))

    scheduled_for = _relative_callback_datetime([text], "Asia/Kolkata", now=now)

    assert scheduled_for == (now + delta).astimezone(UTC)


def test_callback_request_without_a_relative_time_does_not_guess():
    assert _relative_callback_datetime(["call me later"], "Asia/Kolkata") is None


def test_a_parent_who_says_not_to_call_is_not_scheduled():
    assert not _explicit_callback_request(["Please don't call me in five minutes."])


@pytest.mark.asyncio
async def test_relative_callback_is_queued_without_google_calendar(
    monkeypatch,
):
    monkeypatch.delenv("GOOGLE_CALENDAR_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_JSON", raising=False)
    monkeypatch.delenv("GOOGLE_CALENDAR_SERVICE_ACCOUNT_FILE", raising=False)

    run = SimpleNamespace(
        id=87,
        gathered_context={
            "extracted_variables": {
                "callback_requested": True,
                "callback_datetime_ist": (
                    datetime.now(UTC) - timedelta(hours=1)
                ).isoformat(),
            }
        },
        initial_context={"direction": "outbound", "called_number": "+911234567890"},
        logs={
            "conversation": [
                {"role": "user", "content": "Please call me in five minutes."}
            ]
        },
    )
    context = IntegrationCompletionContext(
        workflow_run_id=87,
        workflow_run=run,
        workflow_definition={},
        definition_id=None,
        organization_id=3,
        public_token=None,
    )
    calendar_event = AsyncMock()
    monkeypatch.setattr(
        "api.services.integrations.google_calendar_callback.completion._google_calendar_event",
        calendar_event,
    )
    create_campaign = AsyncMock(return_value=(123, True))
    monkeypatch.setattr(
        "api.services.integrations.google_calendar_callback.completion.db_client.create_parent_callback_campaign_once",
        create_campaign,
    )
    monkeypatch.setattr(
        "api.services.integrations.google_calendar_callback.completion.db_client.get_campaign_by_id",
        AsyncMock(return_value=SimpleNamespace(state="created")),
    )
    start_campaign = AsyncMock()
    monkeypatch.setattr(campaign_runner_service, "start_campaign", start_campaign)
    enqueue_job = AsyncMock()
    monkeypatch.setattr(arq, "enqueue_job", enqueue_job)

    result = await _schedule_one_callback(
        GoogleCalendarCallbackNodeData(name="Google Calendar Callback"), context
    )

    assert result is not None
    assert result["status"] == "scheduled"
    assert result["timezone"] == "Asia/Kolkata"
    assert result["calendar_event_id"] is None
    scheduled_for = datetime.fromisoformat(result["scheduled_for"])
    now = datetime.now(UTC)
    assert now + timedelta(minutes=4, seconds=45) < scheduled_for
    assert scheduled_for < now + timedelta(minutes=5, seconds=15)
    calendar_event.assert_not_awaited()
    assert create_campaign.await_args.kwargs["calendar_event_id"] is None
    start_campaign.assert_awaited_once_with(123)
    enqueue_job.assert_awaited_once()
