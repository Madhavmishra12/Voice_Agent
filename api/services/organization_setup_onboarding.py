from datetime import UTC, datetime

from loguru import logger
from pydantic import ValidationError

from api.db import db_client
from api.enums import OrganizationConfigurationKey
from api.schemas.organization_setup_onboarding import (
    OrganizationSetupOnboardingState,
    OrganizationSetupOnboardingUpdate,
)

_KEY = OrganizationConfigurationKey.PRODUCT_SETUP_ONBOARDING.value


async def get_setup_onboarding_state(
    organization_id: int,
) -> OrganizationSetupOnboardingState:
    row = await db_client.get_configuration(organization_id, _KEY)
    value = row.value if row is not None else None
    if not isinstance(value, dict):
        return OrganizationSetupOnboardingState()
    try:
        return OrganizationSetupOnboardingState.model_validate(value)
    except ValidationError:
        logger.warning(
            "Invalid setup onboarding state for organization {}; returning defaults",
            organization_id,
        )
        return OrganizationSetupOnboardingState()


async def update_setup_onboarding_state(
    organization_id: int,
    update: OrganizationSetupOnboardingUpdate,
) -> OrganizationSetupOnboardingState:
    current = await get_setup_onboarding_state(organization_id)
    data = current.model_dump(mode="python")

    if update.current_step is not None:
        data["current_step"] = update.current_step
    if update.completed_step is not None:
        data["completed_steps"] = sorted(
            set(data["completed_steps"] + [update.completed_step])
        )
    if update.answers is not None:
        step_key = str(update.step or data["current_step"])
        data["answers"] = {**data["answers"], step_key: update.answers}

    data["updated_at"] = datetime.now(UTC)
    state = OrganizationSetupOnboardingState.model_validate(data)
    await db_client.upsert_configuration(
        organization_id,
        _KEY,
        state.model_dump(mode="json", exclude_none=True),
    )
    return state


async def complete_setup_onboarding(
    organization_id: int,
) -> OrganizationSetupOnboardingState:
    state = await get_setup_onboarding_state(organization_id)
    completed_at = state.completed_at or datetime.now(UTC)
    updated_at = datetime.now(UTC)
    completed = state.model_copy(
        update={
            "completed_at": completed_at,
            "updated_at": updated_at,
            "restarted_at": None,
        }
    )
    await db_client.upsert_configuration(
        organization_id,
        _KEY,
        completed.model_dump(mode="json", exclude_none=True),
    )
    return completed


async def restart_setup_onboarding(
    organization_id: int,
) -> OrganizationSetupOnboardingState:
    """Start the setup wizard again from step 1.

    Agents, numbers and keys created by an earlier run are kept; only the
    wizard's progress and answers are cleared.
    """
    now = datetime.now(UTC)
    state = OrganizationSetupOnboardingState(restarted_at=now, updated_at=now)
    await db_client.upsert_configuration(
        organization_id,
        _KEY,
        state.model_dump(mode="json", exclude_none=True),
    )
    return state
