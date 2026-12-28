import uuid
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException

from api.db.models import OrganizationModel, UserModel
from api.routes import channel_campaigns as routes
from api.services.channel_campaigns import whatsapp_agent

WORKFLOW = {
    "nodes": [
        {
            "id": "1",
            "type": "startCall",
            "data": {
                "name": "start call",
                "greeting": "Hindi or English?",
                "prompt": "Today is {{current_time_Asia/Kolkata}}. Ask for a language.",
                "document_uuids": ["d1"],
            },
        },
        {
            "id": "3",
            "type": "endCall",
            "data": {"name": "Polite Close", "prompt": "Thank them."},
        },
        {
            "id": "2",
            "type": "agentNode",
            "data": {
                "name": "Feedback",
                "prompt": "Ask six rating questions.",
                "document_uuids": ["d1", "d2"],
            },
        },
        {"id": "4", "type": "google_calendar_callback", "data": {"name": "Callback"}},
    ],
    "edges": [
        {"source": "1", "target": "2", "data": {"condition": "Language chosen"}},
        {"source": "2", "target": "3", "data": {"label": "All six rated"}},
    ],
}


def test_agent_material_orders_steps_along_the_edges():
    flow, docs = whatsapp_agent._agent_material(WORKFLOW)
    assert docs == ["d1", "d2"]
    assert flow.index("Step 1: start call") < flow.index("Step 2: Feedback")
    assert flow.index("Step 2: Feedback") < flow.index("Step 3: Polite Close")
    assert "Move on to step 2 (Feedback) when: Language chosen" in flow
    assert "Move on to step 3 (Polite Close) when: All six rated" in flow
    assert "Open the conversation with this greeting" in flow
    assert "{{" not in flow and "Asia/Kolkata" in flow  # live time filled in
    assert "Callback" not in flow  # integration nodes are not chat steps


def test_tidy_for_whatsapp():
    assert (
        whatsapp_agent.tidy_for_whatsapp("## Hi\nWe are **growqr**.")
        == "Hi\nWe are *growqr*."
    )


def test_whatsapp_number_adds_india_code():
    assert whatsapp_agent.whatsapp_number("9876543210") == "919876543210"
    assert whatsapp_agent.whatsapp_number("09876543210") == "919876543210"
    assert whatsapp_agent.whatsapp_number("+91 98765 43210") == "919876543210"
    assert whatsapp_agent.whatsapp_number("+1 415 555 0123") == "14155550123"


def test_settings_from_config():
    assert whatsapp_agent.settings_from_config({}) == {
        "auto_reply": False,
        "reply_agent_id": None,
        "reply_to": "leads",  # safe default: never answer friends and family
    }
    assert whatsapp_agent.settings_from_config(
        {"auto_reply": "true", "reply_agent_id": "3", "reply_to": "everyone"}
    ) == {"auto_reply": True, "reply_agent_id": 3, "reply_to": "everyone"}
    assert whatsapp_agent.settings_from_config({"reply_to": "x"})["reply_to"] == "leads"


@pytest.fixture
async def workspace(db_session, async_session):
    org = OrganizationModel(provider_id=f"wa-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"wa-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()
    await db_session.upsert_channel_connection(
        org.id,
        "whatsapp",
        display_name="WhatsApp Web",
        config={
            "mode": "qr",
            "organization_id": str(org.id),
            "phone": "919800000001",
            "auto_reply": "true",
            "reply_agent_id": "42",
        },
        user_id=user.id,
    )
    await db_session.create_crm_contact(
        org.id, user.id, name="Priya Sharma", phone="+91 98765 43210"
    )
    return SimpleNamespace(org=org, user=user)


@pytest.mark.asyncio
async def test_inbound_is_stored_once_linked_to_crm_and_answered(
    db_session, workspace, monkeypatch
):
    org_id = workspace.org.id
    payload = {
        "from": "919876543210",
        "jid": "919876543210@s.whatsapp.net",
        "name": "Priya",
        "text": "What is the fee?",
        "message_id": "M1",
    }
    result = await whatsapp_agent.handle_inbound(org_id, payload)
    assert result == {"stored": True, "reply": True, "agent_id": 42}
    # The same WhatsApp message delivered twice is stored once.
    assert (await whatsapp_agent.handle_inbound(org_id, payload))[
        "reason"
    ] == "duplicate"

    sent = []

    async def fake_generate(organization_id, agent_id, phone):
        history = await db_session.list_whatsapp_messages(organization_id, phone)
        assert [m.body for m in history] == ["What is the fee?"]
        return "The fee is listed on growqr.ai/pricing."

    async def fake_send(organization_id, to_phone, text, jid=None):
        sent.append((to_phone, text, jid))
        return "OUT1"

    async def fake_typing(*args, **kwargs):
        return None

    monkeypatch.setattr(whatsapp_agent, "generate_reply", fake_generate)
    monkeypatch.setattr(whatsapp_agent.whatsapp_qr, "send", fake_send)
    monkeypatch.setattr(whatsapp_agent.whatsapp_qr, "typing", fake_typing)
    monkeypatch.setattr(whatsapp_agent, "REPLY_DEBOUNCE_SECONDS", 0)
    await whatsapp_agent.reply_with_agent(org_id, 42, "919876543210", payload["jid"])

    assert sent == [
        ("919876543210", "The fee is listed on growqr.ai/pricing.", payload["jid"])
    ]
    chat = await db_session.list_whatsapp_messages(org_id, "919876543210")
    assert [(m.direction, m.sender) for m in chat] == [
        ("in", "contact"),
        ("out", "agent"),
    ]
    assert chat[0].contact_name == "Priya Sharma"  # CRM name wins over WhatsApp name
    assert chat[0].crm_contact_id is not None

    (conversation,) = await db_session.list_whatsapp_conversations(org_id)
    assert conversation["messages"] == 2
    assert conversation["last_sender"] == "agent"


@pytest.mark.asyncio
async def test_leads_only_skips_strangers_until_messaged_from_the_app(
    db_session, workspace, monkeypatch
):
    org_id = workspace.org.id
    stranger = {
        "from": "919111111111",
        "text": "Hi, coming for dinner?",
        "message_id": "S1",
    }
    assert await whatsapp_agent.handle_inbound(org_id, stranger) == {
        "stored": True,
        "reply": False,
        "reason": "not a lead",
    }

    # After the business messages them from the app, the agent may answer.
    async def fake_send(organization_id, to_phone, text, jid=None):
        return "OUT"

    monkeypatch.setattr(whatsapp_agent.whatsapp_qr, "send", fake_send)
    await whatsapp_agent.send_and_record(
        org_id, "919111111111", "Hello!", sender="human"
    )
    again = {**stranger, "text": "Who is this?", "message_id": "S2"}
    assert (await whatsapp_agent.handle_inbound(org_id, again))["reply"] is True

    # "everyone" answers anyone.
    connection = await db_session.get_channel_connection(org_id, "whatsapp")
    await db_session.upsert_channel_connection(
        org_id,
        "whatsapp",
        display_name=connection.display_name,
        config={**connection.config, "reply_to": "everyone"},
        user_id=workspace.user.id,
    )
    other = {"from": "919222222222", "text": "Hey", "message_id": "S3"}
    assert (await whatsapp_agent.handle_inbound(org_id, other))["reply"] is True


@pytest.mark.asyncio
async def test_burst_of_messages_gets_one_reply(monkeypatch):
    monkeypatch.setattr(whatsapp_agent, "REPLY_DEBOUNCE_SECONDS", 0.05)
    generated, sent = [], []

    async def fake_generate(organization_id, agent_id, phone):
        generated.append(phone)
        return "One answer"

    async def fake_send(organization_id, to_phone, text, *, sender, chat_jid=None):
        sent.append(text)

    async def fake_typing(*args, **kwargs):
        return None

    monkeypatch.setattr(whatsapp_agent, "generate_reply", fake_generate)
    monkeypatch.setattr(whatsapp_agent, "send_and_record", fake_send)
    monkeypatch.setattr(whatsapp_agent.whatsapp_qr, "typing", fake_typing)
    import asyncio

    await asyncio.gather(
        *(
            whatsapp_agent.reply_with_agent(99, 1, "919000000001", None)
            for _ in range(3)
        )
    )
    assert generated == ["919000000001"]
    assert sent == ["One answer"]


@pytest.mark.asyncio
async def test_inbound_route_requires_bridge_token(monkeypatch):
    monkeypatch.setenv("WHATSAPP_BRIDGE_TOKEN", "right")
    request = routes.InboundWhatsApp(organization_id=1, text="hi")
    with pytest.raises(HTTPException) as info:
        await routes.whatsapp_qr_inbound(
            request, BackgroundTasks(), x_bridge_token="wrong"
        )
    assert info.value.status_code == 401
    with pytest.raises(HTTPException):
        await routes.whatsapp_qr_inbound(
            request, BackgroundTasks(), x_bridge_token=None
        )
