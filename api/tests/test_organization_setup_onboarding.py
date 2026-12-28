from types import SimpleNamespace

import pytest

from api.enums import OrganizationConfigurationKey
from api.schemas.organization_setup_onboarding import OrganizationSetupOnboardingUpdate
from api.services import organization_setup_onboarding as setup_service


class FakeOrganizationConfigurationClient:
    def __init__(self):
        self.values = {}

    async def get_configuration(self, organization_id, key):
        value = self.values.get((organization_id, key))
        return SimpleNamespace(value=value) if value is not None else None

    async def upsert_configuration(self, organization_id, key, value):
        self.values[(organization_id, key)] = value


@pytest.mark.asyncio
async def test_setup_progress_is_organization_scoped_and_merges_steps(monkeypatch):
    fake_db = FakeOrganizationConfigurationClient()
    monkeypatch.setattr(setup_service, "db_client", fake_db)
    key = OrganizationConfigurationKey.PRODUCT_SETUP_ONBOARDING.value
    fake_db.values[(10, key)] = {
        "current_step": 3,
        "completed_steps": [1, 2],
        "answers": {
            "1": {"business_name": "Northwind"},
            "2": {"industry": "Healthcare"},
        },
        "completed_at": None,
        "updated_at": None,
    }

    state = await setup_service.update_setup_onboarding_state(
        10,
        OrganizationSetupOnboardingUpdate(
            step=3,
            current_step=4,
            completed_step=3,
            answers={"use_case": "recruiting"},
        ),
    )

    assert state.current_step == 4
    assert state.completed_steps == [1, 2, 3]
    assert state.answers == {
        "1": {"business_name": "Northwind"},
        "2": {"industry": "Healthcare"},
        "3": {"use_case": "recruiting"},
    }
    assert state.updated_at is not None
    assert (
        await setup_service.get_setup_onboarding_state(11)
        == setup_service.OrganizationSetupOnboardingState()
    )


@pytest.mark.asyncio
async def test_finish_setup_stamps_completion_time(monkeypatch):
    fake_db = FakeOrganizationConfigurationClient()
    monkeypatch.setattr(setup_service, "db_client", fake_db)

    state = await setup_service.complete_setup_onboarding(25)

    assert state.completed_at is not None
    assert state.updated_at is not None
    assert fake_db.values[
        (25, OrganizationConfigurationKey.PRODUCT_SETUP_ONBOARDING.value)
    ]["completed_at"]


@pytest.mark.asyncio
async def test_campaign_step_is_saved_as_step_ten(monkeypatch):
    fake_db = FakeOrganizationConfigurationClient()
    monkeypatch.setattr(setup_service, "db_client", fake_db)

    state = await setup_service.update_setup_onboarding_state(
        12,
        OrganizationSetupOnboardingUpdate(
            step=10,
            current_step=8,
            completed_step=10,
            answers={"campaign_channels": ["voice_call", "facebook", "x"]},
        ),
    )

    assert state.current_step == 8
    assert state.completed_steps == [10]
    assert state.answers["10"]["campaign_channels"] == ["voice_call", "facebook", "x"]


def test_setup_step_above_ten_is_rejected():
    with pytest.raises(ValueError):
        OrganizationSetupOnboardingUpdate(step=11)


@pytest.mark.asyncio
async def test_restart_clears_progress_and_marks_restart(monkeypatch):
    fake_db = FakeOrganizationConfigurationClient()
    monkeypatch.setattr(setup_service, "db_client", fake_db)
    key = OrganizationConfigurationKey.PRODUCT_SETUP_ONBOARDING.value
    fake_db.values[(10, key)] = {
        "current_step": 9,
        "completed_steps": [1, 2, 3],
        "answers": {"1": {"business_name": "Northwind"}},
        "completed_at": "2026-12-01T00:00:00Z",
    }

    state = await setup_service.restart_setup_onboarding(10)

    assert state.current_step == 1
    assert state.completed_steps == []
    assert state.answers == {}
    assert state.completed_at is None
    assert state.restarted_at is not None
    stored = fake_db.values[(10, key)]
    assert "completed_at" not in stored and stored["restarted_at"]

    completed = await setup_service.complete_setup_onboarding(10)
    assert completed.completed_at is not None
    assert completed.restarted_at is None
