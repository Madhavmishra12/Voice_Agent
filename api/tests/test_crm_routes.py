from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from api.routes import crm


def test_crm_contact_requires_phone_or_email():
    with pytest.raises(ValidationError, match="phone number or email"):
        crm.CRMContactCreate(name="Priya")


@pytest.mark.asyncio
async def test_create_contact_uses_workspace_pipeline_and_owner(monkeypatch):
    now = datetime.now(UTC)
    saved = {}

    async def get_configuration(organization_id, key):
        assert organization_id == 23
        assert key == crm.SETUP_KEY
        return SimpleNamespace(
            value={"answers": {"4": {"stages": "New\nQualified\nWon"}}}
        )

    async def create_crm_contact(**kwargs):
        saved.update(kwargs)
        return SimpleNamespace(
            id=71,
            owner_user_id=kwargs["owner_user_id"],
            name=kwargs["name"],
            phone=kwargs["phone"],
            email=kwargs["email"],
            company=kwargs["company"],
            stage=kwargs["stage"],
            source=kwargs["source"],
            notes=kwargs["notes"],
            created_at=now,
            updated_at=now,
        )

    monkeypatch.setattr(crm.db_client, "get_configuration", get_configuration)
    monkeypatch.setattr(crm.db_client, "create_crm_contact", create_crm_contact)

    response = await crm.create_contact(
        crm.CRMContactCreate(name="  Priya Shah ", phone=" +91 98765 43210 "),
        SimpleNamespace(id=12, selected_organization_id=23, email="owner@example.com"),
    )

    assert response.stage == "New"
    assert response.name == "Priya Shah"
    assert response.owner_email == "owner@example.com"
    assert saved == {
        "organization_id": 23,
        "owner_user_id": 12,
        "name": "Priya Shah",
        "phone": "+91 98765 43210",
        "email": None,
        "company": None,
        "stage": "New",
        "source": "manual",
        "notes": "",
    }


def _task(**overrides):
    now = datetime.now(UTC)
    values = {
        "id": 5,
        "contact_id": None,
        "created_by_user_id": 12,
        "assignee_user_id": None,
        "title": "Call back",
        "description": "",
        "status": "open",
        "priority": "medium",
        "due_at": None,
        "completed_at": None,
        "created_at": now,
        "updated_at": now,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


USER = SimpleNamespace(id=12, selected_organization_id=23, email="owner@example.com")


@pytest.mark.asyncio
async def test_create_task_rejects_contact_from_another_workspace(monkeypatch):
    async def get_crm_contact(contact_id, organization_id):
        assert organization_id == 23

    monkeypatch.setattr(crm.db_client, "get_crm_contact", get_crm_contact)

    with pytest.raises(crm.HTTPException) as exc:
        await crm.create_task(crm.CRMTaskCreate(title="Call", contact_id=99), USER)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_create_task_rejects_assignee_outside_workspace(monkeypatch):
    async def get_organization_users(organization_id):
        return [SimpleNamespace(id=12, email="owner@example.com")]

    monkeypatch.setattr(crm.db_client, "get_organization_users", get_organization_users)

    with pytest.raises(crm.HTTPException) as exc:
        await crm.create_task(
            crm.CRMTaskCreate(title="Call", assignee_user_id=777), USER
        )
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_create_task_links_contact_and_assignee(monkeypatch):
    saved = {}

    async def get_crm_contact(contact_id, organization_id):
        return SimpleNamespace(id=contact_id, name="Priya Shah")

    async def get_organization_users(organization_id):
        return [SimpleNamespace(id=12, email="owner@example.com")]

    async def create_crm_task(**kwargs):
        saved.update(kwargs)
        return _task(contact_id=8, assignee_user_id=12, title=kwargs["title"])

    async def get_crm_owner_emails(user_ids):
        return {12: "owner@example.com"}

    monkeypatch.setattr(crm.db_client, "get_crm_contact", get_crm_contact)
    monkeypatch.setattr(crm.db_client, "get_organization_users", get_organization_users)
    monkeypatch.setattr(crm.db_client, "create_crm_task", create_crm_task)
    monkeypatch.setattr(crm.db_client, "get_crm_owner_emails", get_crm_owner_emails)

    response = await crm.create_task(
        crm.CRMTaskCreate(title="  Call back  ", contact_id=8, assignee_user_id=12),
        USER,
    )

    assert saved["organization_id"] == 23
    assert saved["created_by_user_id"] == 12
    assert saved["title"] == "Call back"
    assert response.contact_name == "Priya Shah"
    assert response.assignee_email == "owner@example.com"


def test_task_rejects_unknown_status():
    with pytest.raises(ValidationError):
        crm.CRMTaskCreate(title="Call", status="archived")


@pytest.mark.asyncio
async def test_update_missing_task_returns_404(monkeypatch):
    async def get_crm_task(task_id, organization_id):
        assert organization_id == 23

    monkeypatch.setattr(crm.db_client, "get_crm_task", get_crm_task)

    with pytest.raises(crm.HTTPException) as exc:
        await crm.update_task(5, crm.CRMTaskUpdate(status="done"), USER)
    assert exc.value.status_code == 404
