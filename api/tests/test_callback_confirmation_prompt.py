from types import SimpleNamespace

from api.services.workflow.pipecat_engine_context_composer import (
    CALLBACK_CONFIRMATION_INSTRUCTIONS,
    compose_system_prompt_for_node,
)


def _compose(*, callback_enabled=True, timezone="Asia/Kolkata"):
    conversation_node = SimpleNamespace(
        add_global_prompt=False,
        node_type="agentNode",
        prompt="Current time: {{current_time_Asia/Kolkata}}. Run the feedback survey.",
    )
    callback_node = SimpleNamespace(
        data=SimpleNamespace(
            callback_enabled=callback_enabled,
            timezone=timezone,
        ),
        node_type="google_calendar_callback",
    )

    def render(prompt):
        return prompt.replace(
            "{{current_time_Asia/Kolkata}}", "2026-11-27 19:45:00 IST"
        ).replace("{{current_time_Australia/Sydney}}", "2026-11-27 22:15:00 AEDT")

    return compose_system_prompt_for_node(
        node=conversation_node,
        workflow=SimpleNamespace(
            global_node_id=None,
            nodes={"agent": conversation_node, "callback": callback_node},
        ),
        format_prompt=render,
        has_recordings=False,
    )


def test_enabled_callback_confirms_delay_after_the_current_call_ends():
    prompt = _compose().text

    assert "2026-11-27 19:45:00 IST" in prompt
    assert "after the current call completes" in prompt
    assert "5 मिनट बाद मैं आपको कॉल करूँगी" in prompt
    assert "5 minutes after we end this call" in prompt
    assert (
        "Do not mention or repeat today's date, a clock time, timezone, or AM/PM"
        in prompt
    )
    assert "This callback-specific instruction overrides" in prompt
    assert "7:50" not in prompt
    assert "{{current_time_Asia/Kolkata}}" not in prompt


def test_callback_confirmation_does_not_speak_the_current_time():
    prompt = _compose(timezone="Australia/Sydney").text

    assert "2026-11-27 19:45:00 IST" in prompt
    assert "Live local date and time for calculating the callback" not in prompt
    assert "Okay, I'll call you at" not in prompt


def test_disabled_callback_does_not_add_callback_confirmation_instruction():
    prompt = _compose(callback_enabled=False).text

    assert CALLBACK_CONFIRMATION_INSTRUCTIONS.splitlines()[0] not in prompt
