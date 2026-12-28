from datetime import UTC, datetime

import pytest

from api.services.reports.dashboard import DashboardService, classify_call


@pytest.mark.parametrize(
    ("disposition", "completed", "seconds", "expected"),
    [
        ("user_hangup", True, 42.0, "connected"),
        ("end_call", True, None, "connected"),
        ("no-answer", True, 0.0, "missed"),
        ("busy", False, None, "missed"),
        ("pipeline_error", True, 12.0, "failed"),
        ("error", False, None, "failed"),
        (None, False, None, "not_connected"),
        (None, True, 30.0, "connected"),
    ],
)
def test_classify_call(disposition, completed, seconds, expected):
    assert classify_call(disposition, completed, seconds) == expected


def _run(disposition, completed, seconds, mode="plivo", call_type="outbound"):
    return {
        "id": 1,
        "workflow_id": 7,
        "workflow_name": "Agent",
        "created_at": datetime(2026, 12, 1, 10, tzinfo=UTC),
        "is_completed": completed,
        "call_type": call_type,
        "mode": mode,
        "disposition": disposition,
        "duration_seconds": None if seconds is None else str(seconds),
    }


def test_metrics_counts_rates_and_talk_time():
    runs = [
        _run("user_hangup", True, 60),
        _run("end_call", True, 30, call_type="inbound"),
        _run("no-answer", True, 0),
        _run("pipeline_error", True, 5),
        _run(None, False, None, mode="smallwebrtc"),
    ]
    metrics = DashboardService()._metrics(runs)
    assert metrics["total_calls"] == 5
    assert metrics["connected_calls"] == 2
    assert metrics["missed_calls"] == 1
    assert metrics["failed_calls"] == 1
    assert metrics["connect_rate"] == 40.0
    assert metrics["total_talk_time_seconds"] == 90.0
    assert metrics["average_duration_seconds"] == 45.0
    assert (
        metrics["outbound_calls"],
        metrics["inbound_calls"],
        metrics["web_calls"],
    ) == (3, 1, 1)


def test_metrics_empty_period():
    metrics = DashboardService()._metrics([])
    assert metrics["total_calls"] == 0
    assert metrics["connect_rate"] is None
    assert metrics["average_duration_seconds"] is None
