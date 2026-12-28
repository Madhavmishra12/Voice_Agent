"""Place one outbound AI phone call from a workflow.

Shared by the Dialer page and by agentic automations. Mirrors the public
agent trigger path: resolve telephony, reserve a concurrency slot, create the
run, check quota, then ask the provider to dial.
"""

import random
from dataclasses import dataclass
from typing import Any

from loguru import logger

from api.db import db_client
from api.enums import WorkflowStatus
from api.services.call_concurrency import CallConcurrencyLimitError, call_concurrency
from api.services.quota_service import authorize_workflow_run_start
from api.services.telephony.dial_number import DialNumberError, to_international
from api.services.telephony.factory import get_telephony_provider_by_id
from api.services.telephony.outbound_readiness import (
    OutboundConfigurationNotFoundError,
    OutboundSetupIncompleteError,
    resolve_outbound_configuration_id,
)
from api.services.workflow.initial_context import merge_external_initial_context
from api.services.workflow.run_creation import prepare_workflow_run_inputs
from api.services.workflow_run_failure import mark_workflow_run_failed
from api.utils.common import get_backend_endpoints


class OutboundCallError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass
class OutboundCallResult:
    workflow_run_id: int
    workflow_run_name: str


async def place_outbound_call(
    *,
    organization_id: int,
    workflow_id: int,
    phone_number: str,
    source: str,
    initial_context: dict[str, Any] | None = None,
    telephony_configuration_id: int | None = None,
    from_phone_number_id: int | None = None,
) -> OutboundCallResult:
    phone_number = (phone_number or "").strip()
    if len("".join(ch for ch in phone_number if ch.isdigit())) < 6:
        raise OutboundCallError(400, "Enter a valid phone number.")

    workflow = await db_client.get_workflow(
        workflow_id, organization_id=organization_id
    )
    if workflow is None:
        raise OutboundCallError(404, "Agent not found.")
    status = getattr(workflow.status, "value", workflow.status)
    if status != WorkflowStatus.ACTIVE.value:
        raise OutboundCallError(400, "This agent is archived.")
    if workflow.user_id is None:
        raise OutboundCallError(409, "This agent has no execution owner.")

    try:
        config_id = await resolve_outbound_configuration_id(
            telephony_configuration_id, organization_id, db=db_client
        )
        provider = await get_telephony_provider_by_id(config_id, organization_id)
    except OutboundSetupIncompleteError as e:
        raise OutboundCallError(400, str(e)) from e
    except (OutboundConfigurationNotFoundError, ValueError) as e:
        raise OutboundCallError(
            400, "Add a telephony provider before placing calls."
        ) from e
    if not provider.validate_config():
        raise OutboundCallError(400, "Your telephony provider is not fully configured.")

    from_number: str | None = None
    caller_country: str | None = None
    if from_phone_number_id is not None:
        phone_row = await db_client.get_phone_number_for_config(
            from_phone_number_id, config_id
        )
        if not phone_row or not phone_row.is_active:
            raise OutboundCallError(400, "Caller ID number not found.")
        from_number = phone_row.address_normalized
        caller_country = phone_row.country_code
    else:
        numbers = await db_client.list_phone_numbers_for_config(config_id)
        caller_country = next(
            (n.country_code for n in numbers if n.is_active and n.country_code),
            None,
        )
    try:
        phone_number = to_international(phone_number, caller_country)
    except DialNumberError as e:
        raise OutboundCallError(400, str(e)) from e

    context = {
        "provider": provider.PROVIDER_NAME,
        "direction": "outbound",
        "phone_number": phone_number,
        "trigger_mode": "production",
        "telephony_configuration_id": config_id,
        "triggered_by": source,
    }
    context = merge_external_initial_context(context, initial_context or {})
    context["called_number"] = phone_number
    if from_number is not None:
        context["caller_number"] = from_number

    try:
        slot = await call_concurrency.acquire_org_slot(
            organization_id, source=source, timeout=0
        )
    except CallConcurrencyLimitError as e:
        raise OutboundCallError(
            429, "Too many calls are running. Try again shortly."
        ) from e

    run_name = f"WR-{source.upper()}-{random.randint(1000, 9999)}"
    try:
        run_inputs = await prepare_workflow_run_inputs(
            db_client,
            workflow,
            initial_context=context,
            use_draft=False,
            include_template_context=False,
        )
        workflow_run = await db_client.create_workflow_run(
            name=run_name,
            workflow_id=workflow.id,
            mode=provider.PROVIDER_NAME,
            initial_context=run_inputs.initial_context,
            user_id=workflow.user_id,
            organization_id=organization_id,
            definition_id=run_inputs.definition_id,
            use_draft=run_inputs.use_draft,
        )
        await call_concurrency.bind_workflow_run(slot, workflow_run.id)
    except Exception:
        await call_concurrency.release_slot(slot)
        raise

    quota = await authorize_workflow_run_start(
        workflow_id=workflow.id,
        organization_id=organization_id,
        workflow_run_id=workflow_run.id,
    )
    if not quota.has_quota:
        await mark_workflow_run_failed(
            workflow_run.id, quota.error_message or "Quota exceeded"
        )
        await call_concurrency.release_workflow_run_slot(workflow_run.id)
        raise OutboundCallError(
            getattr(quota, "status_code", 402), quota.error_message or "Quota exceeded"
        )

    try:
        backend_endpoint, _ = await get_backend_endpoints()
        webhook_url = (
            f"{backend_endpoint}/api/v1/telephony/{provider.WEBHOOK_ENDPOINT}"
            f"?workflow_id={workflow.id}"
            f"&workflow_run_id={workflow_run.id}"
            f"&organization_id={organization_id}"
        )
        result = await provider.initiate_call(
            to_number=phone_number,
            webhook_url=webhook_url,
            workflow_run_id=workflow_run.id,
            from_number=from_number,
            workflow_id=workflow.id,
            organization_id=organization_id,
        )
    except Exception as e:
        logger.warning(f"Failed to initiate call for run {workflow_run.id}: {e}")
        await mark_workflow_run_failed(workflow_run.id, f"Failed to initiate call: {e}")
        await call_concurrency.release_workflow_run_slot(workflow_run.id)
        raise OutboundCallError(400, f"Failed to start the call: {e}") from e

    gathered = {
        "provider": provider.PROVIDER_NAME,
        "triggered_by": source,
        **(result.provider_metadata or {}),
    }
    telephony_context = {"called_number": phone_number}
    if result.caller_number:
        telephony_context["caller_number"] = result.caller_number
    try:
        await db_client.update_workflow_run(
            run_id=workflow_run.id,
            gathered_context=gathered,
            initial_context=telephony_context,
        )
    except Exception as e:  # noqa: BLE001 - the call is already ringing
        logger.warning(
            f"Call started for run {workflow_run.id}; metadata save failed: {e}"
        )

    return OutboundCallResult(
        workflow_run_id=workflow_run.id, workflow_run_name=run_name
    )
