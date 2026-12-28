import uuid
from email.message import EmailMessage
from types import SimpleNamespace

import pytest

from api.db.models import OrganizationModel, UserModel
from api.services.channel_campaigns import inbox, providers


def test_contact_key():
    assert inbox.contact_key("bulk_email", " Priya@Example.COM ") == "priya@example.com"
    assert inbox.contact_key("bulk_sms", "98765 43210") == "919876543210"
    assert inbox.contact_key("bulk_sms", "+91 98765 43210") == "919876543210"


def test_imap_host():
    assert inbox.imap_host({"host": "smtp.gmail.com"}) == "imap.gmail.com"
    assert inbox.imap_host({"host": "smtp.office365.com"}) == "outlook.office365.com"
    assert inbox.imap_host({"host": "smtp.zoho.in"}) == "imap.zoho.in"
    assert inbox.imap_host({"host": "smtp-relay.brevo.com"}) is None
    assert inbox.imap_host({"host": "email-smtp.ap-south-1.amazonaws.com"}) is None
    assert inbox.imap_host({"host": "x", "imap_host": "mail.example.com"}) == (
        "mail.example.com"
    )


def test_reply_text_drops_the_quoted_email():
    message = EmailMessage()
    message.set_content(
        "Yes, please send the demo link.\n\nOn Tue, 16 Dec 2026 at 17:00, "
        "Fcoused <me@example.com> wrote:\n> Hi there,\n> Would you like a demo?"
    )
    assert inbox.reply_text(message) == "Yes, please send the demo link."


@pytest.fixture
async def workspace(db_session, async_session):
    org = OrganizationModel(provider_id=f"inbox-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"inbox-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()
    await db_session.upsert_channel_connection(
        org.id,
        "bulk_email",
        display_name="Gmail",
        config={
            "host": "smtp.gmail.com",
            "port": "587",
            "username": "me@example.com",
            "password": "app-pass",
            "from_email": "me@example.com",
        },
        user_id=user.id,
    )
    contact = await db_session.create_crm_contact(
        org.id, user.id, name="Priya Sharma", phone="+91 98765 43210"
    )
    return SimpleNamespace(org=org, user=user, contact=contact)


@pytest.mark.asyncio
async def test_sent_email_reply_is_imported_and_answered(
    db_session, workspace, monkeypatch
):
    org_id = workspace.org.id
    await inbox.record_outbound(
        org_id,
        "bulk_email",
        "Priya@Example.com",
        "Would you like a demo?",
        sender="campaign",
        subject="Let AI follow up",
        provider_message_id="<sent-1@example.com>",
        contact=workspace.contact,
    )

    seen_ids = []

    def fake_fetch(config, host, sent_ids):
        seen_ids.append((host, sent_ids))
        return [
            {
                "original": "<sent-1@example.com>",
                "message_id": "<reply-1@mail.example.com>",
                "from_name": "Priya",
                "from_email": "priya@example.com",
                "subject": "Re: Let AI follow up",
                "text": "Yes please!",
            }
        ]

    monkeypatch.setattr(inbox, "_fetch_replies", fake_fetch)
    assert await inbox.sync_email_replies(org_id, force=True) == 1
    assert seen_ids == [("imap.gmail.com", {"<sent-1@example.com>"})]
    # The same reply is imported once.
    assert await inbox.sync_email_replies(org_id, force=True) == 0

    sent = []

    async def fake_send(config, to, subject, body, in_reply_to=None):
        sent.append((to, subject, body, in_reply_to))
        return "<answer-1@example.com>"

    monkeypatch.setattr(providers, "send_email", fake_send)
    await inbox.send_reply(org_id, "bulk_email", "priya@example.com", "Here it is.")
    assert sent == [
        (
            "priya@example.com",
            "Re: Let AI follow up",
            "Here it is.",
            "<reply-1@mail.example.com>",
        )
    ]

    chat = await db_session.list_whatsapp_messages(
        org_id, "priya@example.com", channel="bulk_email"
    )
    assert [(m.direction, m.sender) for m in chat] == [
        ("out", "campaign"),
        ("in", "contact"),
        ("out", "human"),
    ]
    assert chat[0].contact_name == "Priya Sharma"
    (conversation,) = await db_session.list_whatsapp_conversations(
        org_id, channel="bulk_email"
    )
    assert conversation["messages"] == 3
    # Email conversations never show up in the WhatsApp inbox.
    assert await db_session.list_whatsapp_conversations(org_id) == []


@pytest.mark.asyncio
async def test_sms_sends_are_listed_per_number(db_session, workspace):
    org_id = workspace.org.id
    await inbox.record_outbound(
        org_id, "bulk_sms", "98765 43210", "Hello from Fcoused", sender="campaign"
    )
    (conversation,) = await db_session.list_whatsapp_conversations(
        org_id, channel="bulk_sms"
    )
    assert conversation["contact_phone"] == "919876543210"
    assert conversation["contact_name"] == "Priya Sharma"  # matched to the lead


def test_inbox_status_notes():
    assert inbox.inbox_status("bulk_sms", {})["replies"] is False
    assert inbox.inbox_status("bulk_email", {"host": "smtp.gmail.com"})["replies"]
    assert not inbox.inbox_status("bulk_email", {"host": "smtp-relay.brevo.com"})[
        "replies"
    ]


@pytest.mark.asyncio
async def test_new_email_uses_the_given_subject(db_session, workspace, monkeypatch):
    sent = []

    async def fake_send(config, to, subject, body, in_reply_to=None):
        sent.append((to, subject, in_reply_to))
        return "<new-1@example.com>"

    monkeypatch.setattr(providers, "send_email", fake_send)
    await inbox.send_reply(
        workspace.org.id, "bulk_email", "New@Example.com", "Hello", subject="Demo?"
    )
    assert sent == [("new@example.com", "Demo?", None)]
