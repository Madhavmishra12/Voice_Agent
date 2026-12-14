"""Generate a starter workflow from a use-case description with the
organization's own LLM (no third-party workflow service)."""

from __future__ import annotations

import json
import re
import uuid

from fastapi import HTTPException
from loguru import logger
from pipecat.processors.aggregators.llm_context import LLMContext

from api.services.configuration.ai_model_configuration import (
    get_resolved_ai_model_configuration,
)

_SYSTEM_PROMPT = """You design phone voice agents. Given a call type, a use case
and a description of what the agent must do, reply with ONLY a JSON object (no
markdown, no commentary) with these keys:

  "name": short workflow name (max 60 chars)
  "greeting_prompt": instructions for the opening of the call: who the agent is,
      how it greets and what it asks first. Written to the agent in 2nd person.
  "agent_prompt": detailed instructions for the main conversation: goals, the
      information to collect or give, step-by-step flow, tone, how to handle
      objections or questions, and rules (short spoken replies, one question
      at a time, never invent facts). Written to the agent in 2nd person.
  "end_prompt": how to close the call politely.
  "end_condition": when the conversation should move to the closing step.

All prompts must be suitable for a spoken phone conversation."""


def _extract_json(text: str) -> dict:
    text = (text or "").strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fenced:
        text = fenced.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]
    return json.loads(text)


def _build_definition(spec: dict, call_type: str) -> dict:
    start_id, agent_id, end_id = (f"node-{uuid.uuid4().hex[:8]}" for _ in range(3))
    inbound = call_type.upper() == "INBOUND"
    return {
        "nodes": [
            {
                "id": start_id,
                "type": "startCall",
                "position": {"x": 80, "y": 80},
                "data": {
                    "name": "Greeting",
                    "prompt": spec.get("greeting_prompt")
                    or (
                        "Greet the caller warmly and ask how you can help."
                        if inbound
                        else "Introduce yourself and the reason for your call."
                    ),
                    "allow_interrupt": True,
                    "add_global_prompt": False,
                    "delayed_start": False,
                    "pre_call_fetch_mode": "disabled",
                    "is_start": True,
                },
            },
            {
                "id": agent_id,
                "type": "agentNode",
                "position": {"x": 400, "y": 80},
                "data": {
                    "name": "Main Conversation",
                    "prompt": spec.get("agent_prompt") or "",
                    "allow_interrupt": True,
                    "add_global_prompt": False,
                    "extraction_enabled": False,
                    "tool_uuids": [],
                    "document_uuids": [],
                },
            },
            {
                "id": end_id,
                "type": "endCall",
                "position": {"x": 720, "y": 80},
                "data": {
                    "name": "Close Call",
                    "prompt": spec.get("end_prompt")
                    or "Thank the caller and end the call politely.",
                    "add_global_prompt": False,
                    "is_end": True,
                },
            },
        ],
        "edges": [
            {
                "id": f"{start_id}-{agent_id}",
                "source": start_id,
                "target": agent_id,
                "type": "custom",
                "animated": True,
                "data": {
                    "label": "Continue",
                    "condition": "After the opening exchange, continue the main conversation.",
                },
            },
            {
                "id": f"{agent_id}-{end_id}",
                "source": agent_id,
                "target": end_id,
                "type": "custom",
                "animated": True,
                "data": {
                    "label": "End call",
                    "condition": spec.get("end_condition")
                    or "The goal of the call is complete, or the caller wants to end the call.",
                },
            },
        ],
        "viewport": {"x": 0, "y": 0, "zoom": 0.8},
    }


async def generate_workflow_from_description(
    *,
    organization_id: int | None,
    call_type: str,
    use_case: str,
    activity_description: str,
) -> dict:
    """Return {"name", "workflow_definition"} built with the org's own LLM."""
    from api.services.pipecat.service_factory import create_llm_service

    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    if resolved.effective.llm is None:
        raise HTTPException(
            status_code=400,
            detail=(
                "Set up an LLM in Model Configurations first. It is used to "
                "write the workflow from your description."
            ),
        )

    llm = create_llm_service(
        resolved.effective, usage_context="workflow_builder", spoken_output=False
    )
    context = LLMContext()
    context.set_messages(
        [
            {
                "role": "user",
                "content": (
                    f"Call type: {call_type}\n"
                    f"Use case: {use_case}\n"
                    f"What the agent should do: {activity_description}"
                ),
            }
        ]
    )

    last_error: Exception | None = None
    for _ in range(2):
        try:
            text = await llm.run_inference(context, system_instruction=_SYSTEM_PROMPT)
            spec = _extract_json(text or "")
            if not spec.get("agent_prompt"):
                raise ValueError("LLM response had no agent_prompt")
            return {
                "name": (spec.get("name") or f"{use_case} - {call_type}")[:100],
                "workflow_definition": _build_definition(spec, call_type),
            }
        except Exception as exc:  # retry once on malformed output
            last_error = exc
            logger.warning(f"Workflow generation attempt failed: {exc}")

    raise HTTPException(
        status_code=502,
        detail=f"Your LLM could not generate the workflow: {last_error}",
    )
