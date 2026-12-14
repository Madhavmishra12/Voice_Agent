from datetime import UTC, date, datetime
from unittest.mock import AsyncMock

import pytest

from api.routes.reports import LbsFeedbackDashboardResponse
from api.services.reports import lbs_feedback


@pytest.mark.asyncio
async def test_dashboard_feedback_categories_use_per_response_ratings_and_flag_negative_comments(
    monkeypatch,
):
    run = {
        "id": 42,
        "created_at": datetime(2026, 11, 27, 9, 0, tzinfo=UTC),
        "gathered_context": {},
        "initial_context": {"called_number": "+911234567890"},
        "logs": {
            "conversation": [
                {
                    "role": "assistant",
                    "content": "Please rate food quality from 1 to 5.",
                },
                {"role": "user", "content": "4"},
                {"role": "assistant", "content": "4 अंक के रूप में दर्ज किया है."},
                {"role": "user", "content": "The meal is often cold and bad."},
                {
                    "role": "assistant",
                    "content": "Please rate cleanliness from 1 to 5.",
                },
                {"role": "user", "content": "3"},
                {"role": "assistant", "content": "3 अंक के रूप में दर्ज किया है."},
                {
                    "role": "assistant",
                    "content": "Please rate student safety from 1 to 5.",
                },
                {"role": "user", "content": "1"},
                {"role": "assistant", "content": "1 अंक के रूप में दर्ज किया है."},
                {"role": "assistant", "content": "आखिरी सवाल: कोई सुझाव देना चाहेंगे?"},
                {"role": "user", "content": "The washroom is dirty and unsafe."},
            ]
        },
        "usage_info": {"call_duration_seconds": 300},
        "is_completed": True,
        "transcript_url": None,
    }
    monkeypatch.setattr(
        lbs_feedback.db_client,
        "get_lbs_feedback_runs",
        AsyncMock(return_value=[run]),
    )

    result = await lbs_feedback.LbsFeedbackService().get_dashboard(
        organization_id=7,
        workflow_id=1,
        workflow_name="Vidya",
        timezone="Asia/Kolkata",
        start_date=date(2026, 11, 27),
        end_date=date(2026, 11, 27),
    )

    categories = result["feedback_categories"]
    assert [
        (item["area"], item["rating"]) for item in categories["what_went_well"]
    ] == [("Food quality", 4)]
    assert [(item["area"], item["rating"]) for item in categories["challenges"]] == [
        ("Cleanliness", 3)
    ]
    flagged_sources = {
        (item["source"], item["area"], item["rating"])
        for item in categories["flagged_issues"]
    }
    assert ("rating", "Cleanliness", 3) in flagged_sources
    assert ("rating", "Student safety", 1) in flagged_sources
    assert ("negative_comment", "Food quality", 4) in flagged_sources
    assert [(item["comments"][0]) for item in categories["suggestions"]] == [
        "The washroom is dirty and unsafe."
    ]
    assert any(
        item["source"] == "negative_suggestion"
        and item["comments"] == ["The washroom is dirty and unsafe."]
        for item in categories["flagged_issues"]
    )
    assert LbsFeedbackDashboardResponse.model_validate(result).feedback_categories[
        "suggestions"
    ]
