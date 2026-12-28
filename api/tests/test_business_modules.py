import uuid
from types import SimpleNamespace

import pytest

from api.db.models import OrganizationModel, UserModel
from api.routes import automations as automation_routes
from api.routes import business
from api.services.automations import engine
from api.services.sales_documents import compute_totals, format_number, payment_status


# ---------------------------------------------------------------------------
# Pure logic
# ---------------------------------------------------------------------------
def test_compute_totals_with_tax_and_discount():
    totals = compute_totals(
        [
            {"description": "Plan", "quantity": 2, "unit_price": 1000, "tax_rate": 18},
            {"description": "Setup", "quantity": 1, "unit_price": 500, "tax_rate": 0},
        ],
        discount=100,
    )
    assert totals["subtotal"] == 2500
    assert totals["tax_total"] == 360
    assert totals["discount"] == 100
    assert totals["total"] == 2760
    assert totals["items"][0]["amount"] == 2000


def test_compute_totals_clamps_bad_values():
    totals = compute_totals(
        [{"quantity": -3, "unit_price": "abc", "tax_rate": 500}], discount=99
    )
    assert totals["subtotal"] == 0
    assert totals["discount"] == 0
    assert totals["items"][0]["tax_rate"] == 100


def test_payment_status_and_numbering():
    assert payment_status(100, 100, "sent") == "paid"
    assert payment_status(100, 40, "sent") == "partially_paid"
    assert payment_status(100, 0, "void") == "void"
    assert format_number("invoice", 7) == "INV-0007"
    assert format_number("quote", 12) == "Q-0012"


def test_condition_matching():
    call = {"workflow_id": 4, "outcome": "connected", "disposition": "user_hangup"}
    assert engine.matches_conditions("call_completed", {}, call)
    assert engine.matches_conditions(
        "call_completed", {"workflow_id": 4, "outcomes": ["connected"]}, call
    )
    assert not engine.matches_conditions(
        "call_completed", {"outcomes": ["missed"]}, call
    )
    assert not engine.matches_conditions(
        "call_completed", {"disposition_contains": "xfer"}, call
    )
    assert engine.matches_conditions(
        "lead_stage_changed", {"to_stage": "won"}, {"to_stage": "Won"}
    )
    assert not engine.matches_conditions(
        "document_status_changed",
        {"kind": "invoice", "status": "paid"},
        {"kind": "quote", "status": "paid"},
    )


def test_render_and_decision_parsing():
    assert engine.render("Call {{ name }} at {{phone}}", {"name": "Asha"}) == (
        "Call Asha at "
    )
    assert engine._parse_decision('{"answer": "Yes", "reason": "keen"}') == (
        "yes",
        "keen",
    )
    assert engine._parse_decision("no, not interested")[0] == "no"


def test_webhook_url_must_be_public():
    assert not engine._public_http_url("http://127.0.0.1/hook")
    assert not engine._public_http_url("ftp://example.com/hook")
    assert not engine._public_http_url("http://10.0.0.5/hook")


def test_automation_input_validation():
    with pytest.raises(ValueError):
        automation_routes.AutomationInput(
            name="x", trigger="nope", steps=[{"type": "wait"}]
        )
    with pytest.raises(ValueError):
        automation_routes.AutomationInput(name="x", trigger="lead_created", steps=[])
    with pytest.raises(ValueError):
        automation_routes.AutomationInput(
            name="x", trigger="lead_created", steps=[{"type": "rm_rf"}]
        )


# ---------------------------------------------------------------------------
# Database-backed flows
# ---------------------------------------------------------------------------
@pytest.fixture
async def workspace(db_session, async_session):
    org = OrganizationModel(provider_id=f"biz-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"biz-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()
    return SimpleNamespace(
        org=org,
        user=SimpleNamespace(
            id=user.id, selected_organization_id=org.id, email="owner@example.com"
        ),
    )


@pytest.mark.asyncio
async def test_quote_to_invoice_and_payment(db_session, workspace, monkeypatch):
    events = []

    async def capture(org_id, trigger, event):
        events.append((trigger, event["status"]))
        return []

    monkeypatch.setattr(business, "emit_automation_event", capture)
    product = await business.create_product(
        business.ProductInput(name="Gold plan", unit_price=1000, tax_rate=18),
        workspace.user,
    )
    quote = await business.create_document(
        business.DocumentInput(
            kind="quote",
            customer_name="Asha",
            items=[
                business.LineItem(
                    product_id=product.id, quantity=2, unit_price=1000, tax_rate=18
                )
            ],
        ),
        workspace.user,
    )
    assert quote.number == "Q-0001"
    assert quote.total == 2360

    invoice = await business.convert_quote(quote.id, workspace.user)
    assert invoice.kind == "invoice" and invoice.number == "INV-0001"
    assert invoice.source_document_id == quote.id
    refreshed = await business.get_document(quote.id, workspace.user)
    assert refreshed.status == "accepted"

    partly = await business.record_payment(
        invoice.id, business.PaymentInput(amount=1000), workspace.user
    )
    assert partly.status == "partially_paid"
    paid = await business.record_payment(
        invoice.id, business.PaymentInput(amount=5000), workspace.user
    )
    assert paid.status == "paid" and paid.amount_paid == 2360
    assert ("document_status_changed", "paid") in events

    other_org_user = SimpleNamespace(id=0, selected_organization_id=-1)
    with pytest.raises(Exception):
        await business.get_document(quote.id, other_org_user)


@pytest.mark.asyncio
async def test_automation_runs_steps_and_pauses_on_wait(
    db_session, workspace, monkeypatch
):
    enqueued = []

    async def fake_enqueue(run_id, defer_seconds=0):
        enqueued.append((run_id, defer_seconds))

    monkeypatch.setattr(engine, "enqueue_automation_run", fake_enqueue)
    org_id = workspace.org.id
    contact = await db_session.create_crm_contact(
        org_id, None, name="Ravi", phone="+91 98765 11111", stage="New", source="manual"
    )
    automation = await db_session.create_automation(
        org_id,
        {
            "name": "Hot lead follow-up",
            "trigger": "call_completed",
            "conditions": {"outcomes": ["connected"]},
            "steps": [
                {"type": "update_lead_stage", "stage": "Qualified"},
                {
                    "type": "create_task",
                    "title": "Call {{name}} back",
                    "due_in_hours": 2,
                },
                {"type": "wait", "minutes": 30},
                {"type": "add_note", "text": "Followed up"},
            ],
        },
    )

    started = await engine.emit_automation_event(
        org_id,
        "call_completed",
        {"outcome": "connected", "phone": "9876511111", "name": "Ravi"},
    )
    assert len(started) == 1
    assert (
        await engine.emit_automation_event(
            org_id, "call_completed", {"outcome": "missed", "phone": "9876511111"}
        )
        == []
    )

    run_id = started[0]
    await engine.run_automation_job(run_id)
    run = await db_session.get_automation_run(run_id)
    assert run.status == "waiting" and run.next_step == 3
    assert enqueued[-1] == (run_id, 1800)
    updated = await db_session.get_crm_contact(contact.id, org_id)
    assert updated.stage == "Qualified"
    tasks = await db_session.list_crm_tasks(org_id)
    assert any(task.title == "Call Ravi back" for task, _ in tasks)

    await engine.run_automation_job(run_id)
    run = await db_session.get_automation_run(run_id)
    assert run.status == "completed"
    assert "Followed up" in (await db_session.get_crm_contact(contact.id, org_id)).notes
    refreshed = await db_session.get_automation(automation.id, org_id)
    assert refreshed.run_count == 1

    summary = await db_session.automation_run_summary(org_id)
    assert summary == {"total_runs": 1, "leads_reached": 1, "running_now": 0}


@pytest.mark.asyncio
async def test_automation_depth_limit_stops_loops(db_session, workspace, monkeypatch):
    monkeypatch.setattr(engine, "enqueue_automation_run", lambda *a, **k: None)
    await db_session.create_automation(
        workspace.org.id,
        {
            "name": "loop",
            "trigger": "lead_created",
            "conditions": {},
            "steps": [{"type": "add_note", "text": "x"}],
        },
    )
    assert (
        await engine.emit_automation_event(
            workspace.org.id,
            "lead_created",
            {"name": "A", "automation_depth": engine.MAX_AUTOMATION_DEPTH},
        )
        == []
    )
