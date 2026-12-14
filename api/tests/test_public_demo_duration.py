from api.services.pipecat.run_pipeline import _resolve_max_call_duration_seconds
from api.services.workflow.public_demo_language import PUBLIC_DEMO_CONTEXT_KEY
from api.services.workflow.public_demo_limiter import DEMO_CALL_DURATION_SECONDS
from api.services.workflow.public_demo_service import DEMO_DURATION_SECONDS


def test_public_demo_duration_is_one_minute_across_session_and_pipeline():
    assert DEMO_CALL_DURATION_SECONDS == 60
    assert DEMO_DURATION_SECONDS == 60
    assert (
        _resolve_max_call_duration_seconds(
            {"max_call_duration": 300}, {PUBLIC_DEMO_CONTEXT_KEY: True}
        )
        == 60
    )


def test_call_duration_limit_preserves_normal_workflow_settings():
    assert _resolve_max_call_duration_seconds({"max_call_duration": 300}, {}) == 300
    assert (
        _resolve_max_call_duration_seconds(
            {"max_call_duration": 30}, {PUBLIC_DEMO_CONTEXT_KEY: True}
        )
        == 30
    )
