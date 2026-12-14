from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest

from api.routes import channel_campaigns as routes
from api.services.channel_campaigns import providers, runner
from api.services.channel_campaigns.channels import (
    masked_config,
    merge_config,
    render_message,
)

USER = SimpleNamespace(id=7, selected_organization_id=31, email="owner@example.com")
NOW = datetime(2026, 12, 14, 6, 0, tzinfo=UTC)  # 11:30 in Asia/Kolkata


def campaign(**overrides):
    values = {
        "id": 5,
        "organization_id": 31,
        "name": "Launch",
        "channels": ["bulk_email", "bulk_sms", "x"],
        "audience": "all_leads",
        "audience_stage": None,
        "message": "Hi {first_name}, see what {company} can do.",
        "email_subject": "Hello {name}",
        "image_url": None,
        "start_date": None,
        "window_start": "10:00",
        "window_end": "19:00",
        "timezone": "Asia/Kolkata",
        "daily_limit": 100,
        "status": "draft",
        "launched_at": None,
        "contact_file": None,
        "workflow_id": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def contact(id, name="Priya Shah", email="priya@example.com", phone="+91 98765 43210"):
    return SimpleNamespace(id=id, name=name, email=email, phone=phone, company="Acme")


EMAIL = {
    "host": "smtp.example.com",
    "port": "587",
    "username": "u",
    "password": "p",
    "from_email": "a@example.com",
}
SMS = {"account_sid": "AC1", "auth_token": "secret-token-1234", "from_number": "+1415"}
X = {"access_token": "x-token"}


# ----- Channel config ---------------------------------------------------------


def test_secrets_are_masked_and_kept_on_update():
    shown = masked_config("bulk_sms", SMS)
    assert shown["auth_token"] == "••••1234"
    assert shown["account_sid"] == "AC1"
    # Sending the masked value back keeps the stored secret.
    merged = merge_config("bulk_sms", SMS, {**shown, "from_number": "+1999"})
    assert merged["auth_token"] == "secret-token-1234"
    assert merged["from_number"] == "+1999"


def test_render_message_personalizes_and_blanks_for_social():
    assert (
        render_message("Hi {first_name} at {company}", contact(1)) == "Hi Priya at Acme"
    )
    assert render_message("Hi {name}!") == "Hi !"


# ----- Launch checks ----------------------------------------------------------


def test_launch_lists_every_missing_piece():
    problems = runner.validate_for_launch(
        campaign(
            channels=["bulk_email", "instagram", "x"],
            message="x" * 300,
            email_subject="",
        ),
        {"bulk_email": EMAIL},
    )
    text = " ".join(problems)
    assert "Connect Instagram first" in text
    assert "Connect X (Twitter) first" in text
    assert "280 characters" in text
    assert "image URL" in text
    assert "email subject" in text


def test_voice_only_campaign_points_to_voice_calls():
    problems = runner.validate_for_launch(campaign(channels=["voice_call"]), {})
    assert "Start voice calls" in problems[0]


def test_delivery_rows_skip_leads_without_contact_details():
    rows = runner.build_delivery_rows(
        campaign(channels=["bulk_email", "whatsapp", "facebook"]),
        [contact(1), contact(2, email=None, phone=None)],
    )
    social = [row for row in rows if row["channel"] == "facebook"]
    assert social == [{"channel": "facebook", "contact_id": None, "recipient": None}]
    skipped = {
        (row["channel"], row["error"]) for row in rows if row.get("status") == "skipped"
    }
    assert skipped == {
        ("bulk_email", "No email address"),
        ("whatsapp", "No phone number"),
    }


def test_contact_window_uses_campaign_timezone_and_start_date():
    assert runner.within_window(campaign(), NOW)  # 11:30 IST
    assert not runner.within_window(campaign(window_start="12:00"), NOW)
    assert not runner.within_window(campaign(start_date="2026-12-15"), NOW)
    assert runner.within_window(campaign(window_start="22:00", window_end="12:00"), NOW)


@pytest.mark.asyncio
async def test_launch_creates_deliveries_once_and_marks_running(monkeypatch):
    created, updates = [], {}

    async def list_channel_connections(org):
        return [SimpleNamespace(channel="bulk_email", config=EMAIL)]

    async def count_channel_deliveries(campaign_id):
        return 0

    async def list_campaign_audience(org, stage):
        assert (org, stage) == (31, None)
        return [contact(1)]

    async def create_channel_deliveries(org, campaign_id, rows):
        created.extend(rows)
        return len(rows)

    async def update_channel_campaign(campaign_id, org, **fields):
        updates.update(fields)

    for name, fn in locals().copy().items():
        if callable(fn) and name != "self":
            monkeypatch.setattr(runner.db_client, name, fn, raising=False)

    count = await runner.launch_campaign(campaign(channels=["bulk_email"]))
    assert count == 1
    assert created[0]["recipient"] == "priya@example.com"
    assert updates["status"] == "running"


# ----- Sending ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_batch_respects_daily_limit_and_posts_social_first(monkeypatch):
    marks, sent_calls = [], []
    pending = [
        (SimpleNamespace(id=1, channel="x", contact_id=None, recipient=None), None),
        (
            SimpleNamespace(
                id=2, channel="bulk_sms", contact_id=11, recipient="+919876543210"
            ),
            contact(11),
        ),
        (
            SimpleNamespace(
                id=3, channel="bulk_sms", contact_id=12, recipient="+919876543211"
            ),
            contact(12),
        ),
    ]

    async def get_channel_campaign(campaign_id, org):
        return campaign(status="running", channels=["bulk_sms", "x"], daily_limit=10)

    async def count_channel_deliveries_sent_since(campaign_id, since):
        return 9  # one lead send left today

    async def list_channel_connections(org):
        return [
            SimpleNamespace(channel="bulk_sms", config=SMS),
            SimpleNamespace(channel="x", config=X),
        ]

    async def list_pending_channel_deliveries(campaign_id, limit):
        remaining = [row for row in pending if row[0].id not in {m[0] for m in marks}]
        return remaining[:limit]

    async def mark_channel_delivery(delivery_id, **fields):
        marks.append((delivery_id, fields["status"]))

    async def send_sms(config, to, body):
        sent_calls.append(("sms", to, body))
        return "SM1"

    async def post_x(config, text):
        sent_calls.append(("x", None, text))
        return "T1"

    for name in [
        "get_channel_campaign",
        "count_channel_deliveries_sent_since",
        "list_channel_connections",
        "list_pending_channel_deliveries",
        "mark_channel_delivery",
    ]:
        monkeypatch.setattr(runner.db_client, name, locals()[name], raising=False)
    monkeypatch.setattr(providers, "send_sms", send_sms)
    monkeypatch.setattr(providers, "post_x", post_x)

    result = await runner.process_campaign(5, 31, now=NOW)

    assert marks == [(1, "sent"), (2, "sent")]
    assert sent_calls[0] == ("x", None, "Hi , see what  can do.")
    assert sent_calls[1] == ("sms", "+919876543210", "Hi Priya, see what Acme can do.")
    assert result == {"sent": 2, "failed": 0, "remaining": 1, "status": "running"}


@pytest.mark.asyncio
async def test_batch_waits_outside_contact_hours(monkeypatch):
    async def get_channel_campaign(campaign_id, org):
        return campaign(status="running", window_start="18:00", window_end="20:00")

    monkeypatch.setattr(
        runner.db_client, "get_channel_campaign", get_channel_campaign, raising=False
    )
    result = await runner.process_campaign(5, 31, now=NOW)
    assert result["status"] == "waiting"


@pytest.mark.asyncio
async def test_x_provider_posts_and_maps_errors(monkeypatch):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers["Authorization"]
        seen["url"] = str(request.url)
        if b"fail" in request.content:
            return httpx.Response(
                403, json={"title": "Forbidden", "detail": "Not allowed"}
            )
        return httpx.Response(201, json={"data": {"id": "1999"}})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        providers.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    assert await providers.post_x(X, "hello") == "1999"
    assert seen == {"auth": "Bearer x-token", "url": "https://api.x.com/2/tweets"}
    with pytest.raises(providers.SendError, match="X returned 403: Not allowed") as exc:
        await providers.post_x(X, "fail")
    assert exc.value.permanent is True


@pytest.mark.asyncio
async def test_instagram_requires_image():
    with pytest.raises(providers.SendError, match="image URL"):
        await providers.post_instagram(
            {"ig_user_id": "1", "access_token": "t"}, "hi", None
        )


# ----- Routes ---------------------------------------------------------------------


@pytest.mark.asyncio
async def test_saving_connection_never_returns_secret(monkeypatch):
    saved = {}

    async def get_channel_connection(org, channel):
        return None

    async def upsert_channel_connection(org, channel, **kwargs):
        saved.update(kwargs)
        return SimpleNamespace(
            channel=channel, config=kwargs["config"], display_name=""
        )

    monkeypatch.setattr(
        routes.db_client,
        "get_channel_connection",
        get_channel_connection,
        raising=False,
    )
    monkeypatch.setattr(
        routes.db_client,
        "upsert_channel_connection",
        upsert_channel_connection,
        raising=False,
    )

    response = await routes.save_channel_connection(
        "bulk_sms", routes.ConnectionUpdate(config=SMS), USER
    )
    assert saved["config"]["auth_token"] == "secret-token-1234"
    assert response.connected is True
    assert "secret-token" not in response.model_dump_json()


@pytest.mark.asyncio
async def test_campaign_rejects_agent_from_another_workspace(monkeypatch):
    async def get_workflow(workflow_id, organization_id):
        assert organization_id == 31

    monkeypatch.setattr(routes.db_client, "get_workflow", get_workflow)
    request = routes.CampaignCreate(
        name="Launch", channels=["voice_call"], workflow_id=99
    )
    with pytest.raises(routes.HTTPException) as exc:
        await routes.create_campaign(request, USER)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_campaign_rejects_contact_file_from_another_workspace():
    request = routes.CampaignCreate(
        name="Launch",
        channels=["voice_call"],
        contact_file={"file_key": "campaigns/2/leads.csv"},
    )
    with pytest.raises(routes.HTTPException) as exc:
        await routes.create_campaign(request, USER)
    assert exc.value.status_code == 403


def test_unknown_channel_is_rejected():
    with pytest.raises(ValueError):
        routes.CampaignCreate(name="Launch", channels=["tiktok"])


class FakeSMTP:
    def __init__(self, starttls):
        self.supports_tls, self.calls = starttls, []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def ehlo(self):
        self.calls.append("ehlo")

    def has_extn(self, name):
        return self.supports_tls

    def starttls(self):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append("login")

    def send_message(self, message):
        self.calls.append(("send", message["To"]))

    def close(self):
        self.calls.append("close")


def test_email_refuses_unencrypted_remote_server(monkeypatch):
    server = FakeSMTP(starttls=False)
    monkeypatch.setattr(providers.smtplib, "SMTP", lambda *a, **k: server)
    with pytest.raises(providers.SendError, match="STARTTLS"):
        providers._send_smtp(EMAIL, "lead@example.com", "Hi", "Body")
    assert "login" not in server.calls


def test_email_uses_starttls_when_offered(monkeypatch):
    server = FakeSMTP(starttls=True)
    monkeypatch.setattr(providers.smtplib, "SMTP", lambda *a, **k: server)
    providers._send_smtp(EMAIL, "lead@example.com", "Hi", "Body")
    assert server.calls[:3] == ["ehlo", "starttls", "ehlo"]
    assert ("send", "lead@example.com") in server.calls
