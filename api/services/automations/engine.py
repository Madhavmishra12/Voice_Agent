"""Agentic AI automations: a trigger, optional conditions, then ordered steps.

Events are emitted by the app (call finished, lead created, stage changed,
quote/invoice status changed). Each matching active automation gets a run,
executed by the ARQ worker one step at a time; a ``wait`` step re-enqueues the
run with a delay, so long multi-step sequences survive restarts.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from loguru import logger

from api.db import db_client
from api.tasks.function_names import FunctionNames
from api.utils.public_url import is_public_http_url

TRIGGERS = {
    "call_completed": "A call finishes",
    "lead_created": "A new lead is added",
    "lead_stage_changed": "A lead moves to a stage",
    "document_status_changed": "A quote or invoice changes status",
}

STEP_TYPES = {
    "wait",
    "ai_decision",
    "update_lead_stage",
    "create_lead",
    "create_task",
    "add_note",
    "start_ai_call",
    "send_webhook",
}

# Calls started by an automation carry this depth; stop runaway loops.
MAX_AUTOMATION_DEPTH = 2
MAX_STEPS = 20


# ---------------------------------------------------------------------------
# Matching
# ---------------------------------------------------------------------------
def matches_conditions(trigger: str, conditions: dict[str, Any], event: dict) -> bool:
    conditions = conditions or {}
    if trigger == "call_completed":
        workflow_id = conditions.get("workflow_id")
        if workflow_id and int(workflow_id) != int(event.get("workflow_id") or 0):
            return False
        outcomes = conditions.get("outcomes") or []
        if outcomes and event.get("outcome") not in outcomes:
            return False
        needle = (conditions.get("disposition_contains") or "").strip().lower()
        if needle and needle not in (event.get("disposition") or "").lower():
            return False
        min_seconds = conditions.get("min_duration_seconds")
        if min_seconds and float(event.get("duration_seconds") or 0) < float(
            min_seconds
        ):
            return False
        return True
    if trigger == "lead_created":
        source = (conditions.get("source") or "").strip().lower()
        if source and source != (event.get("source") or "").lower():
            return False
        stage = (conditions.get("stage") or "").strip().lower()
        return not stage or stage == (event.get("stage") or "").lower()
    if trigger == "lead_stage_changed":
        stage = (conditions.get("to_stage") or "").strip().lower()
        return not stage or stage == (event.get("to_stage") or "").lower()
    if trigger == "document_status_changed":
        kind = conditions.get("kind")
        if kind and kind != event.get("kind"):
            return False
        status = conditions.get("status")
        return not status or status == event.get("status")
    return False


async def emit_automation_event(
    organization_id: int, trigger: str, event: dict[str, Any]
) -> list[int]:
    """Start a run for every active automation matching this event.

    Best-effort: never raises, so callers (calls, CRM writes) are unaffected.
    """
    started: list[int] = []
    try:
        if _depth(event) >= MAX_AUTOMATION_DEPTH:
            return started
        automations = await db_client.list_active_automations_for_trigger(
            organization_id, trigger
        )
        for automation in automations:
            if not matches_conditions(trigger, automation.conditions or {}, event):
                continue
            run = await db_client.create_automation_run(
                organization_id, automation.id, {**event, "trigger": trigger}
            )
            await enqueue_automation_run(run.id)
            started.append(run.id)
    except Exception as e:  # noqa: BLE001
        logger.warning(
            f"Automation event {trigger} for org {organization_id} failed: {e}"
        )
    return started


async def enqueue_automation_run(run_id: int, defer_seconds: int = 0) -> None:
    from api.tasks.arq import enqueue_job

    kwargs: dict[str, Any] = {}
    if defer_seconds:
        kwargs["_defer_by"] = timedelta(seconds=defer_seconds)
    await enqueue_job(FunctionNames.RUN_AUTOMATION, run_id, **kwargs)


# ---------------------------------------------------------------------------
# Execution
# ---------------------------------------------------------------------------
_PLACEHOLDER = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def render(template: str, event: dict[str, Any]) -> str:
    """Replace {{name}}-style placeholders with event values."""

    def value(match: re.Match) -> str:
        found = event.get(match.group(1))
        return "" if found is None else str(found)

    return _PLACEHOLDER.sub(value, template or "")


def _public_http_url(url: str) -> bool:
    return is_public_http_url(url)


async def run_automation_job(run_id: int) -> None:
    run = await db_client.get_automation_run(run_id)
    if run is None or run.status not in ("running", "waiting"):
        return
    automation = await db_client.get_automation(run.automation_id, run.organization_id)
    if automation is None:
        await db_client.update_automation_run(
            run_id, {"status": "failed", "error": "Automation was deleted."}
        )
        return

    event = dict(run.event or {})
    log = list(run.log or [])
    steps = list(automation.steps or [])[:MAX_STEPS]
    index = run.next_step or 0

    while index < len(steps):
        step = steps[index] or {}
        kind = step.get("type")
        entry = {"step": index, "type": kind, "at": datetime.now(UTC).isoformat()}
        try:
            if kind == "wait":
                minutes = max(1, min(int(step.get("minutes") or 1), 60 * 24 * 30))
                entry["result"] = f"Waiting {minutes} min"
                log.append(entry)
                await db_client.update_automation_run(
                    run_id, {"status": "waiting", "next_step": index + 1, "log": log}
                )
                await enqueue_automation_run(run_id, defer_seconds=minutes * 60)
                return
            outcome = await _execute_step(run.organization_id, kind, step, event)
            entry["result"] = outcome.get("result", "done")
            event.update(outcome.get("event", {}))
            log.append(entry)
            if outcome.get("stop"):
                await db_client.update_automation_run(
                    run_id,
                    {
                        "status": "stopped",
                        "next_step": index + 1,
                        "log": log,
                        "event": event,
                        "finished_at": datetime.now(UTC),
                    },
                )
                return
        except Exception as e:  # noqa: BLE001 - recorded on the run
            entry["error"] = str(e)[:500]
            log.append(entry)
            await db_client.update_automation_run(
                run_id,
                {
                    "status": "failed",
                    "next_step": index,
                    "log": log,
                    "event": event,
                    "error": str(e)[:500],
                    "finished_at": datetime.now(UTC),
                },
            )
            return
        index += 1
        await db_client.update_automation_run(
            run_id,
            {"status": "running", "next_step": index, "log": log, "event": event},
        )

    await db_client.update_automation_run(
        run_id,
        {
            "status": "completed",
            "next_step": index,
            "log": log,
            "event": event,
            "finished_at": datetime.now(UTC),
        },
    )


def _depth(event: dict) -> int:
    try:
        return int(event.get("automation_depth") or 0)
    except (TypeError, ValueError):
        return 0


async def _contact(organization_id: int, event: dict) -> Any:
    contact_id = event.get("contact_id")
    if contact_id:
        return await db_client.get_crm_contact(int(contact_id), organization_id)
    if event.get("phone"):
        return await db_client.find_crm_contact_by_phone(
            organization_id, event["phone"]
        )
    return None


async def _execute_step(
    organization_id: int, kind: str | None, step: dict, event: dict
) -> dict[str, Any]:
    if kind == "update_lead_stage":
        contact = await _contact(organization_id, event)
        if contact is None:
            return {"result": "No matching lead; skipped"}
        stage = (step.get("stage") or "").strip()[:60]
        if not stage:
            raise ValueError("Choose a stage.")
        previous = contact.stage
        updated = await db_client.update_crm_contact(
            contact.id, organization_id, stage=stage
        )
        if updated is not None and previous != stage:
            await emit_automation_event(
                organization_id,
                "lead_stage_changed",
                {
                    **contact_event(updated),
                    "from_stage": previous,
                    "to_stage": stage,
                    "automation_depth": _depth(event) + 1,
                },
            )
        return {"result": f"Moved {contact.name} to {stage}", "event": {"stage": stage}}

    if kind == "create_lead":
        existing = await _contact(organization_id, event)
        if existing is not None:
            return {
                "result": f"Lead already exists: {existing.name}",
                "event": {"contact_id": existing.id, "name": existing.name},
            }
        phone = event.get("phone")
        if not phone and not event.get("email"):
            return {"result": "No phone or email on the event; skipped"}
        contact = await db_client.create_crm_contact(
            organization_id,
            None,
            name=render(step.get("name") or "{{phone}}", event)[:160] or phone,
            phone=phone,
            email=event.get("email"),
            stage=(step.get("stage") or "New")[:60],
            source="automation",
            notes="",
        )
        await emit_automation_event(
            organization_id,
            "lead_created",
            {**contact_event(contact), "automation_depth": _depth(event) + 1},
        )
        return {
            "result": f"Created lead {contact.name}",
            "event": {"contact_id": contact.id, "name": contact.name},
        }

    if kind == "create_task":
        contact = await _contact(organization_id, event)
        hours = float(step.get("due_in_hours") or 24)
        task = await db_client.create_crm_task(
            organization_id,
            None,
            contact_id=contact.id if contact else None,
            title=render(step.get("title") or "Follow up", event)[:200],
            description=render(step.get("description") or "", event)[:4000],
            priority=step.get("priority")
            if step.get("priority") in ("low", "medium", "high")
            else "medium",
            status="open",
            due_at=datetime.now(UTC) + timedelta(hours=hours),
        )
        return {"result": f"Created task “{task.title}”"}

    if kind == "add_note":
        contact = await _contact(organization_id, event)
        if contact is None:
            return {"result": "No matching lead; skipped"}
        note = render(step.get("text") or "", event).strip()
        stamp = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
        notes = f"{contact.notes}\n[{stamp}] {note}".strip()[:4000]
        await db_client.update_crm_contact(contact.id, organization_id, notes=notes)
        return {"result": f"Added a note to {contact.name}"}

    if kind == "start_ai_call":
        from api.services.telephony.outbound_call import place_outbound_call

        contact = await _contact(organization_id, event)
        phone = (contact.phone if contact else None) or event.get("phone")
        if not phone:
            return {"result": "No phone number; skipped"}
        workflow_id = int(step.get("workflow_id") or 0)
        if not workflow_id:
            raise ValueError("Choose the agent to call with.")
        result = await place_outbound_call(
            organization_id=organization_id,
            workflow_id=workflow_id,
            phone_number=phone,
            source="automation",
            initial_context={
                "automation_depth": _depth(event) + 1,
                "customer_name": contact.name if contact else event.get("name"),
            },
        )
        return {"result": f"Started AI call (run #{result.workflow_run_id})"}

    if kind == "send_webhook":
        url = (step.get("url") or "").strip()
        if not _public_http_url(url):
            raise ValueError("Webhook URL must be a public http(s) address.")
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.post(url, json=event)
        if response.status_code >= 400:
            raise ValueError(f"Webhook returned HTTP {response.status_code}")
        return {"result": f"Webhook delivered (HTTP {response.status_code})"}

    if kind == "ai_decision":
        return await _ai_decision(organization_id, step, event)

    raise ValueError(f"Unknown step type: {kind}")


async def _ai_decision(organization_id: int, step: dict, event: dict) -> dict:
    """Ask the organization's LLM a yes/no question; stop the run on "no"."""
    from pipecat.processors.aggregators.llm_context import LLMContext

    from api.services.configuration.ai_model_configuration import (
        get_resolved_ai_model_configuration,
    )
    from api.services.pipecat.service_factory import create_llm_service

    question = (step.get("question") or "").strip()
    if not question:
        raise ValueError("Write the question the AI should answer.")
    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    if resolved.effective.llm is None:
        raise ValueError("Connect an LLM in Model Configurations first.")

    transcript = event.get("transcript") or ""
    if not transcript and event.get("workflow_run_id"):
        transcript = await _call_transcript(int(event["workflow_run_id"]))
    facts = {k: v for k, v in event.items() if k not in ("transcript",)}
    llm = create_llm_service(
        resolved.effective, usage_context="automation", spoken_output=False
    )
    context = LLMContext()
    context.set_messages(
        [
            {
                "role": "user",
                "content": (
                    f"Question: {question}\n\nEvent data:\n"
                    f"{json.dumps(facts, default=str)[:4000]}\n\n"
                    f"Call transcript:\n{transcript[:12000] or '(none)'}"
                ),
            }
        ]
    )
    text = await llm.run_inference(
        context,
        system_instruction=(
            "You decide whether an automation should continue. Reply with JSON "
            'only: {"answer": "yes" or "no", "reason": "<one short sentence>"}.'
        ),
    )
    answer, reason = _parse_decision(text or "")
    if answer == "yes":
        return {"result": f"AI said yes: {reason}", "event": {"ai_reason": reason}}
    return {"result": f"AI said no, stopping: {reason}", "stop": True}


def _parse_decision(text: str) -> tuple[str, str]:
    match = re.search(r"\{.*\}", text, re.S)
    if match:
        try:
            data = json.loads(match.group(0))
            answer = str(data.get("answer", "")).strip().lower()
            return ("yes" if answer.startswith("y") else "no"), str(
                data.get("reason", "")
            )[:300]
        except (ValueError, AttributeError):
            pass
    lowered = text.strip().lower()
    return ("yes" if lowered.startswith("yes") else "no"), text.strip()[:300]


async def _call_transcript(workflow_run_id: int) -> str:
    run, _ = await db_client.get_workflow_run_with_context(workflow_run_id)
    logs = (run.logs or {}) if run else {}
    lines = []
    for item in logs.get("conversation") or []:
        if not isinstance(item, dict):
            continue
        role = item.get("role") or item.get("speaker") or ""
        content = item.get("content") or item.get("text") or ""
        if isinstance(content, str) and content.strip():
            lines.append(f"{role}: {content.strip()}")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Event builders used by hooks
# ---------------------------------------------------------------------------
def call_completed_event(workflow_run: Any) -> dict[str, Any]:
    from api.services.reports.dashboard import _duration, classify_call

    initial = workflow_run.initial_context or {}
    gathered = workflow_run.gathered_context or {}
    usage = workflow_run.usage_info or {}
    seconds = _duration(usage.get("call_duration_seconds"))
    disposition = gathered.get("mapped_call_disposition")
    phone = (
        gathered.get("customer_phone_number")
        or initial.get("called_number")
        or initial.get("caller_number")
        or initial.get("phone_number")
    )
    if (workflow_run.call_type or "") == "inbound":
        phone = initial.get("caller_number") or phone
    return {
        "workflow_run_id": workflow_run.id,
        "workflow_id": workflow_run.workflow_id,
        "workflow_name": getattr(workflow_run.workflow, "name", None),
        "direction": workflow_run.call_type,
        "phone": phone,
        "disposition": disposition,
        "outcome": classify_call(disposition, bool(workflow_run.is_completed), seconds),
        "duration_seconds": seconds,
        "name": initial.get("customer_name") or gathered.get("customer_name"),
        "automation_depth": int(initial.get("automation_depth") or 0),
    }


def contact_event(contact: Any) -> dict[str, Any]:
    return {
        "contact_id": contact.id,
        "name": contact.name,
        "phone": contact.phone,
        "email": contact.email,
        "company": contact.company,
        "stage": contact.stage,
        "source": contact.source,
    }
