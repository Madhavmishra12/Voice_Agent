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


def test_business_sums_skip_cancelled_and_unpriced_orders():
    when = datetime(2026, 12, 30, 6, 0, tzinfo=UTC)
    orders = [
        {"created_at": when, "total": 500.0, "currency": "INR", "status": "new"},
        {"created_at": when, "total": 300.0, "currency": "INR", "status": "completed"},
        {"created_at": when, "total": None, "currency": "INR", "status": "new"},
        {"created_at": when, "total": 900.0, "currency": "INR", "status": "cancelled"},
    ]
    result = DashboardService()._business(orders, [when, when])
    assert result == {
        "orders": 3,
        "revenue": 800.0,
        "average_order_value": 400.0,
        "currency": "INR",
        "new_leads": 2,
    }


def test_business_daily_buckets_by_local_day():
    from zoneinfo import ZoneInfo

    daily = [{"date": "2026-12-30"}, {"date": "2026-12-31"}]
    # 20:00 UTC on the 30th is 01:30 on the 31st in India.
    late = datetime(2026, 12, 30, 20, 0, tzinfo=UTC)
    orders = [{"created_at": late, "total": 250.0, "currency": "INR", "status": "new"}]
    DashboardService()._add_business_daily(
        daily, orders, [late], ZoneInfo("Asia/Kolkata")
    )
    assert daily[0] == {"date": "2026-12-30", "orders": 0, "revenue": 0.0, "leads": 0}
    assert daily[1] == {"date": "2026-12-31", "orders": 1, "revenue": 250.0, "leads": 1}
