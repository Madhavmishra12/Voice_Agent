import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest

from api.db.models import (
    OrganizationModel,
    UserModel,
    WorkflowModel,
    WorkflowRunModel,
)
from api.services.channel_campaigns import whatsapp_agent
from api.services.orders import capture

IST = ZoneInfo("Asia/Kolkata")


def test_normalize_order_resolves_local_time_and_totals():
    values = capture.normalize_order(
        {
            "has_order": True,
            "customer_name": "Neha",
            "items": [
                {
                    "name": "Chocolate Truffle Cake",
                    "quantity": "1",
                    "unit": "kg",
                    "details": "eggless, 'Happy Birthday Aarav'",
                    "price": "₹750",
                },
                {"name": "Candles", "quantity": 1, "unit": "box", "price": 50},
            ],
            "needed_at": "2026-12-20T18:00",
            "fulfilment": "pickup",
            "payment_method": "UPI",
            "missing": [],
        },
        IST,
    )
    assert values["payment_method"] == "upi"
    assert values["needed_at"] == datetime(2026, 12, 20, 12, 30, tzinfo=UTC)
    assert values["total"] == 800
    assert values["items"][0]["quantity"] == 1
    assert values["needs_review"] is False


def test_normalize_order_flags_what_is_missing():
    values = capture.normalize_order(
        {"items": [{"name": "Red Velvet Cake"}], "fulfilment": "delivery"}, IST
    )
    assert values["needs_review"] is True
    assert "date and time" in values["review_reason"]
    assert "address" in values["review_reason"]
    assert values["total"] is None


def test_catalog_and_item_summary():
    products = [
        SimpleNamespace(
            name="Black Forest Cake",
            unit_price=600.0,
            currency="INR",
            unit="kg",
            sku=None,
            description="Eggless available",
        )
    ]
    assert capture.format_catalog(products) == (
        "- Black Forest Cake: ₹600 per kg (Eggless available)"
    )
    custom = SimpleNamespace(
        name="Theme Cake",
        unit_price=0.0,
        currency="INR",
        unit="order",
        sku=None,
        description="",
    )
    assert capture.format_catalog([custom]) == (
        "- Theme Cake: no fixed price, the team confirms it on a call"
    )
    assert (
        capture.summarize_items(
            [
                {
                    "name": "Black Forest Cake",
                    "quantity": 2.0,
                    "unit": "kg",
                    "details": "eggless",
                }
            ]
        )
        == "2 kg Black Forest Cake (eggless)"
    )


def test_whatsapp_template_fills_variables_and_fallbacks():
    text = "Menu:\n{{catalog}}\nHi {{customer_name | fallback:there}} {{unknown}}"
    assert whatsapp_agent._fill_template(text, {"catalog": "- Cake"}) == (
        "Menu:\n- Cake\nHi there "
    )


@pytest.fixture
async def shop(db_session, async_session):
    org = OrganizationModel(provider_id=f"orders-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"orders-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()
    workflow = WorkflowModel(name="Riya", user_id=user.id, organization_id=org.id)
    async_session.add(workflow)
    await async_session.flush()
    await capture.save_settings(org.id, [workflow.id], "sb")
    await db_session.create_product(
        org.id, {"name": "Chocolate Truffle Cake", "unit_price": 750, "unit": "kg"}
    )

    async def make_run(caller="+91 98765 43210", conversation=None):
        run = WorkflowRunModel(
            name=f"run-{uuid.uuid4().hex[:6]}",
            workflow_id=workflow.id,
            mode="plivo",
            call_type="inbound",
            state="completed",
            storage_backend="s3",
            initial_context={"direction": "inbound", "caller_number": caller},
            logs={
                "conversation": conversation
                or [
                    {"role": "assistant", "content": "Sugar Bloom Bakery, Riya here."},
                    {"role": "user", "content": "1 kg chocolate cake for tomorrow 6pm"},
                ]
            },
        )
        async_session.add(run)
        await async_session.flush()
        return run

    return SimpleNamespace(org=org, user=user, workflow=workflow, make_run=make_run)


@pytest.mark.asyncio
async def test_call_becomes_order_and_lead(db_session, shop, monkeypatch):
    seen = {}

    async def fake_model(organization_id, prompt, transcript):
        seen["prompt"], seen["transcript"] = prompt, transcript
        return {
            "has_order": True,
            "customer_name": "Neha Gupta",
            "items": [
                {
                    "name": "Chocolate Truffle Cake",
                    "quantity": 1,
                    "unit": "kg",
                    "details": "eggless",
                    "price": 750,
                }
            ],
            "needed_at": "2026-12-20T18:00",
            "fulfilment": "pickup",
            "payment_method": "cash",
            "missing": [],
        }

    monkeypatch.setattr(capture, "_ask_model", fake_model)
    run = await shop.make_run()
    order = await capture.capture_order_for_run(run.id)

    assert order.number == "SB-0001"
    assert order.total == 750
    assert order.source == "phone"
    assert not order.needs_review
    assert "Chocolate Truffle Cake: ₹750 per kg" in seen["prompt"]
    assert "Customer: 1 kg chocolate cake" in seen["transcript"]

    lead = await db_session.get_crm_contact(order.contact_id, shop.org.id)
    assert lead.name == "Neha Gupta"
    assert lead.source == "Phone order"
    assert "Order SB-0001: 1 kg Chocolate Truffle Cake (eggless)" in lead.notes
    assert "pay by cash" in lead.notes

    # The same call never makes a second order.
    again = await capture.capture_order_for_run(run.id)
    assert again.id == order.id

    # A second call from the same number goes on the same lead.
    second = await capture.capture_order_for_run((await shop.make_run("9876543210")).id)
    assert second.contact_id == lead.id
    assert second.number == "SB-0002"
    context = await capture.caller_context(shop.org.id, "+919876543210")
    assert context["customer_name"] == "Neha Gupta"


@pytest.mark.asyncio
async def test_unreadable_call_is_kept_for_review(db_session, shop, monkeypatch):
    async def broken_model(*_args):
        raise RuntimeError("model down")

    monkeypatch.setattr(capture, "_ask_model", broken_model)
    run = await shop.make_run(
        conversation=[
            {"role": "user", "content": "I want a cake"},
            {"role": "assistant", "content": "Which flavour?"},
            {"role": "user", "content": "Pineapple, 2 kg"},
        ]
    )
    order = await capture.capture_order_for_run(run.id)
    assert order.needs_review
    assert "Listen to the call" in order.review_reason


@pytest.mark.asyncio
async def test_other_agents_and_question_only_calls_make_no_order(
    db_session, shop, monkeypatch
):
    async def no_order(*_args):
        return {"has_order": False}

    monkeypatch.setattr(capture, "_ask_model", no_order)
    assert await capture.capture_order_for_run((await shop.make_run()).id) is None

    await capture.save_settings(shop.org.id, [], None)
    assert await capture.capture_order_for_run((await shop.make_run()).id) is None
    assert await db_session.list_orders(shop.org.id) == []
