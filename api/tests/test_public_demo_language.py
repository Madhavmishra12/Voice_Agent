from types import SimpleNamespace

from api.schemas.ai_model_configuration import EffectiveAIModelConfiguration
from api.services.workflow import public_demo_service
from api.services.workflow.dto import ReactFlowDTO
from api.services.workflow.public_demo_language import (
    PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE,
    PUBLIC_DEMO_CONTEXT_KEY,
    PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY,
    apply_public_demo_language,
    public_demo_greeting_override,
    public_demo_prompt_instruction,
    selected_public_demo_language,
)
from api.services.workflow.public_demo_workflow import (
    PUBLIC_DEMO_WORKFLOW_NAME,
    build_public_demo_workflow_definition,
)


def test_public_demo_language_is_applied_to_copied_sarvam_settings():
    original = EffectiveAIModelConfiguration.model_validate(
        {
            "stt": {"provider": "sarvam", "api_key": "test-key"},
            "tts": {"provider": "sarvam", "api_key": "test-key"},
        }
    )

    selected = apply_public_demo_language(original, "ta-IN")

    assert selected.stt.language == "ta-IN"
    assert selected.tts.language == "ta-IN"
    assert original.stt.language == "unknown"
    assert original.tts.language == "hi-IN"


def test_selected_language_only_applies_to_marked_demo_context():
    context = {
        PUBLIC_DEMO_CONTEXT_KEY: True,
        PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY: "pa-IN",
    }

    assert selected_public_demo_language(context) == "pa-IN"
    assert (
        selected_public_demo_language({PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY: "pa-IN"})
        is None
    )

    prompt = public_demo_prompt_instruction("Workflow prompt", context)
    assert "Punjabi (ਪੰਜਾਬੀ, pa-IN)" in prompt
    assert "Do not ask the visitor to choose a language again." in prompt
    assert "feminine forms" in prompt
    assert "मैं कर सकती हूँ" in prompt
    assert "never 'मैं कर सकता हूँ'" in prompt
    assert "Fcoused Demo Assistant" in prompt
    assert "pronounced like the English word 'focused'" in prompt
    assert "'ਫੋਕਸਡ'" in prompt
    assert "Do not say the Latin spelling 'Fcoused' aloud." in prompt
    assert "Vidya" not in prompt
    assert public_demo_prompt_instruction("Workflow prompt", {}) == "Workflow prompt"


def test_demo_greeting_is_localized_and_hindi_uses_feminine_self_reference():
    greeting = public_demo_greeting_override(
        {
            PUBLIC_DEMO_CONTEXT_KEY: True,
            PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY: "hi-IN",
        }
    )

    assert greeting == {
        "type": "text",
        "text": "नमस्ते, मैं फोकस्ड की AI वॉइस एजेंट हूँ। मैं आपकी कैसे मदद कर सकती हूँ?",
    }
    assert public_demo_greeting_override({}) is None

    english_greeting = public_demo_greeting_override(
        {
            PUBLIC_DEMO_CONTEXT_KEY: True,
            PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY: "en-IN",
        }
    )
    assert (
        english_greeting["text"]
        == "Hello, I’m Focused’s AI voice agent. How can I help?"
    )


def test_every_demo_language_uses_a_phonetic_spoken_brand_name():
    from api.services.workflow.public_demo_language import (
        PUBLIC_DEMO_GREETING_BY_LANGUAGE,
        PUBLIC_DEMO_LANGUAGE_OPTIONS,
    )

    assert set(PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE) == {
        option["code"] for option in PUBLIC_DEMO_LANGUAGE_OPTIONS
    }
    assert set(PUBLIC_DEMO_GREETING_BY_LANGUAGE) == set(
        PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE
    )
    for language_code, spoken_brand in PUBLIC_DEMO_BRAND_SPOKEN_BY_LANGUAGE.items():
        greeting = PUBLIC_DEMO_GREETING_BY_LANGUAGE[language_code]
        assert spoken_brand in greeting
        assert "Fcoused" not in greeting


def test_public_demo_workflow_is_separate_from_customer_lbs_flow():
    definition = build_public_demo_workflow_definition()
    graph = ReactFlowDTO.model_validate(definition)

    assert PUBLIC_DEMO_WORKFLOW_NAME == "Fcoused Demo Agent"
    assert [node.type for node in graph.nodes] == [
        "startCall",
        "agentNode",
        "endCall",
    ]
    assert len(graph.edges) == 2
    serialized = str(definition).lower()
    assert "lbs" not in serialized
    assert "vidya" not in serialized
    assert "google_calendar_callback" not in serialized


def test_public_demo_run_keeps_fixed_workflow_and_stores_language_in_run_context(
    monkeypatch,
):
    captured = {}
    workflow = SimpleNamespace(id=1, status="active", organization_id=20, user_id=30)
    embed_token = SimpleNamespace(
        id=40,
        settings={"fcoused_demo": True},
        allowed_domains=public_demo_service.DEMO_ALLOWED_DOMAINS,
    )

    async def _get_workflow(workflow_id):
        assert workflow_id == 1
        return workflow

    async def _get_embed_tokens(*_args, **_kwargs):
        return [embed_token]

    async def _reserve(_ip_address):
        return None

    async def _prepare(_db_client, _workflow):
        return SimpleNamespace(initial_context={"existing": "kept"}, definition_id=50)

    async def _create_workflow_run(**kwargs):
        captured.update(kwargs)
        return SimpleNamespace(id=60)

    async def _create_embed_session(**_kwargs):
        return None

    monkeypatch.setattr(public_demo_service, "DEMO_WORKFLOW_ID", 1)
    monkeypatch.setattr(
        public_demo_service.db_client, "get_workflow_by_id", _get_workflow
    )
    monkeypatch.setattr(
        public_demo_service.db_client, "get_embed_tokens_by_workflow", _get_embed_tokens
    )
    monkeypatch.setattr(
        public_demo_service.db_client, "create_workflow_run", _create_workflow_run
    )
    monkeypatch.setattr(
        public_demo_service.db_client, "create_embed_session", _create_embed_session
    )
    monkeypatch.setattr(public_demo_service, "reserve_demo_call", _reserve)
    monkeypatch.setattr(public_demo_service, "prepare_workflow_run_inputs", _prepare)

    import asyncio

    session = asyncio.run(
        public_demo_service.start_public_demo_session(
            ip_address="203.0.113.7",
            user_agent="test-browser",
            origin=public_demo_service.DEMO_PUBLIC_ORIGIN,
            language_code="mr-IN",
        )
    )

    assert session["workflow_id"] == 1
    assert session["duration_seconds"] == 60
    assert session["language_code"] == "mr-IN"
    assert captured["initial_context"]["existing"] == "kept"
    assert captured["initial_context"][PUBLIC_DEMO_CONTEXT_KEY] is True
    assert captured["initial_context"][PUBLIC_DEMO_LANGUAGE_CONTEXT_KEY] == "mr-IN"
    assert captured["initial_context"]["greeting_override"] == {
        "type": "text",
        "text": "नमस्कार, मी फोकस्डची AI व्हॉइस एजंट आहे. मी कशी मदत करू?",
    }
