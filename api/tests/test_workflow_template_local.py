"""Tests for creating a workflow from a description with the org's own LLM."""

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api.routes.workflow import router
from api.services.auth.depends import get_user
from api.services.workflow import local_workflow_generator as generator
from api.services.workflow.dto import ReactFlowDTO

_REQUEST = {
    "call_type": "inbound",
    "use_case": "customer support",
    "activity_description": "Answer customer questions about billing",
}


def _make_test_app() -> FastAPI:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_user] = lambda: SimpleNamespace(
        id=1, provider_id="provider-1", selected_organization_id=11
    )
    return app


class _FakeLLM:
    def __init__(self, reply: str):
        self.reply = reply

    async def run_inference(self, context, system_instruction=None):
        return self.reply


def _resolved(llm):
    return SimpleNamespace(effective=SimpleNamespace(llm=llm))


@pytest.mark.asyncio
async def test_generator_builds_valid_workflow_from_llm_json():
    reply = (
        "```json\n"
        + json.dumps(
            {
                "name": "Billing Support",
                "greeting_prompt": "Greet the caller.",
                "agent_prompt": "Answer billing questions.",
                "end_prompt": "Say goodbye.",
                "end_condition": "Caller is done.",
            }
        )
        + "\n```"
    )
    with (
        patch.object(
            generator,
            "get_resolved_ai_model_configuration",
            AsyncMock(return_value=_resolved(object())),
        ),
        patch(
            "api.services.pipecat.service_factory.create_llm_service",
            lambda *a, **k: _FakeLLM(reply),
        ),
    ):
        result = await generator.generate_workflow_from_description(
            organization_id=11,
            call_type="INBOUND",
            use_case="x",
            activity_description="y",
        )

    assert result["name"] == "Billing Support"
    definition = ReactFlowDTO.model_validate(result["workflow_definition"])
    assert [n.type for n in definition.nodes] == ["startCall", "agentNode", "endCall"]


@pytest.mark.asyncio
async def test_generator_requires_an_llm():
    with patch.object(
        generator,
        "get_resolved_ai_model_configuration",
        AsyncMock(return_value=_resolved(None)),
    ):
        with pytest.raises(HTTPException) as exc:
            await generator.generate_workflow_from_description(
                organization_id=11,
                call_type="INBOUND",
                use_case="x",
                activity_description="y",
            )
    assert exc.value.status_code == 400


def test_route_returns_generator_error_status():
    client = TestClient(_make_test_app())
    with patch(
        "api.routes.workflow.generate_workflow_from_description",
        AsyncMock(side_effect=HTTPException(status_code=502, detail="LLM failed")),
    ):
        response = client.post("/workflow/create/template", json=_REQUEST)
    assert response.status_code == 502
    assert response.json()["detail"] == "LLM failed"
