import json
from datetime import UTC, datetime
from types import SimpleNamespace

import httpx
import pytest

from api.routes import channel_campaigns as routes
from api.services.channel_campaigns import providers, runner
from api.services.channel_campaigns.channels import (
    masked_config,
    merge_config,
    missing_fields,
    render_message,
)

USER = SimpleNamespace(id=7, selected_organization_id=31, email="owner@example.com")
NOW = datetime(2026, 12, 14, 6, 0, tzinfo=UTC)  # 11:30 in Asia/Kolkata


def campaign(**overrides):
    values = {
        "id": 5,
        "organization_id": 31,
        "name": "Launch",
        "channels": ["bulk_email", "bulk_sms", "linkedin"],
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
SMS = {"api_key": "secret-token-1234", "sender_id": "", "dlt_message_id": ""}
LINKEDIN = {"author_urn": "urn:li:organization:123", "access_token": "token"}


# ----- Channel config ---------------------------------------------------------


def test_secrets_are_masked_and_kept_on_update():
    shown = masked_config("bulk_sms", SMS)
    assert shown["api_key"] == "••••1234"
    # Sending the masked value back keeps the stored secret.
    merged = merge_config("bulk_sms", SMS, {**shown, "sender_id": "GROWQR"})
    assert merged["api_key"] == "secret-token-1234"
    assert merged["sender_id"] == "GROWQR"


def test_render_message_personalizes_and_blanks_for_social():
    assert (
        render_message("Hi {first_name} at {company}", contact(1)) == "Hi Priya at Acme"
    )
    assert render_message("Hi {name}!") == "Hi !"


# ----- Launch checks ----------------------------------------------------------


def test_launch_lists_every_missing_piece():
    problems = runner.validate_for_launch(
        campaign(
            channels=["bulk_email", "instagram", "linkedin"],
            message="x" * 3001,
            email_subject="",
        ),
        {"bulk_email": EMAIL},
    )
    text = " ".join(problems)
    assert "Connect Instagram first" in text
    assert "Connect LinkedIn first" in text
    assert "3000 characters" in text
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
        (
            SimpleNamespace(id=1, channel="linkedin", contact_id=None, recipient=None),
            None,
        ),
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
        return campaign(
            status="running", channels=["bulk_sms", "linkedin"], daily_limit=10
        )

    async def count_channel_deliveries_sent_since(campaign_id, since):
        return 9  # one lead send left today

    async def list_channel_connections(org):
        return [
            SimpleNamespace(channel="bulk_sms", config=SMS),
            SimpleNamespace(channel="linkedin", config=LINKEDIN),
        ]

    async def list_pending_channel_deliveries(campaign_id, limit):
        remaining = [row for row in pending if row[0].id not in {m[0] for m in marks}]
        return remaining[:limit]

    async def mark_channel_delivery(delivery_id, **fields):
        marks.append((delivery_id, fields["status"]))

    async def send_sms(config, to, body):
        sent_calls.append(("sms", to, body))
        return "SM1"

    async def post_linkedin(config, text):
        sent_calls.append(("linkedin", None, text))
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
    monkeypatch.setattr(providers, "post_linkedin", post_linkedin)

    result = await runner.process_campaign(5, 31, now=NOW)

    assert marks == [(1, "sent"), (2, "sent")]
    assert sent_calls[0] == ("linkedin", None, "Hi , see what  can do.")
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
async def test_linkedin_provider_posts_and_maps_errors(monkeypatch):
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers["Authorization"]
        seen["version"] = request.headers["LinkedIn-Version"]
        seen["url"] = str(request.url)
        if b"fail" in request.content:
            return httpx.Response(
                403, json={"status": 403, "message": "Not enough permissions"}
            )
        return httpx.Response(201, headers={"x-restli-id": "urn:li:share:42"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        providers.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    assert await providers.post_linkedin(LINKEDIN, "hello") == "urn:li:share:42"
    assert seen == {
        "auth": "Bearer token",
        "version": providers.LINKEDIN_VERSION,
        "url": "https://api.linkedin.com/rest/posts",
    }
    with pytest.raises(
        providers.SendError, match="LinkedIn returned 403: Not enough permissions"
    ) as exc:
        await providers.post_linkedin(LINKEDIN, "fail")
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
    assert saved["config"]["api_key"] == "secret-token-1234"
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


@pytest.mark.asyncio
async def test_linkedin_rejects_bad_author_before_calling_api():
    with pytest.raises(providers.SendError):
        await providers.post_linkedin(
            {"author_urn": "linkedin.com/company/x", "access_token": "t"}, "Hi"
        )


# ----- Fast2SMS ---------------------------------------------------------------


def _mock_http(monkeypatch, handler):
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        providers.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )


def test_indian_mobile_normalizes_and_rejects_others():
    assert providers.indian_mobile("+91 98765 43210") == "9876543210"
    assert providers.indian_mobile("09876543210") == "9876543210"
    assert providers.indian_mobile("9876543210") == "9876543210"
    for bad in ("+14155550123", "2200000000", "12345"):
        with pytest.raises(providers.SendError):
            providers.indian_mobile(bad)


@pytest.mark.asyncio
async def test_send_sms_uses_quick_route_then_dlt(monkeypatch):
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append((request.headers["authorization"], json.loads(request.content)))
        return httpx.Response(200, json={"return": True, "request_id": "r1"})

    _mock_http(monkeypatch, handler)
    assert await providers.send_sms(SMS, "+919876543210", "Hello") == "r1"
    assert sent[-1] == (
        "secret-token-1234",
        {"route": "q", "message": "Hello", "numbers": "9876543210"},
    )
    dlt = {**SMS, "sender_id": "GROWQR", "dlt_message_id": "171234"}
    await providers.send_sms(dlt, "9876543210", "Priya|GrowQR")
    assert sent[-1][1] == {
        "route": "dlt",
        "sender_id": "GROWQR",
        "message": "171234",
        "variables_values": "Priya|GrowQR",
        "numbers": "9876543210",
    }


@pytest.mark.asyncio
async def test_send_sms_reports_fast2sms_errors(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={
                "return": False,
                "status_code": 995,
                "message": "Spamming detected",
            },
        )

    _mock_http(monkeypatch, handler)
    with pytest.raises(providers.SendError, match="Spamming detected"):
        await providers.send_sms(SMS, "9876543210", "Hello")


@pytest.mark.asyncio
async def test_send_sms_explains_first_recharge_rule(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            400,
            json={
                "return": False,
                "status_code": 999,
                "message": "You need to complete one transaction of 100 INR or more before using API route.",
            },
        )

    _mock_http(monkeypatch, handler)
    with pytest.raises(providers.SendError, match="recharge of ₹100"):
        await providers.send_sms(SMS, "09800000001", "hy")


@pytest.mark.asyncio
async def test_check_sms_reads_wallet(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/dev/wallet"
        return httpx.Response(
            200, json={"return": "true", "wallet": "50.0000", "sms_count": 200}
        )

    _mock_http(monkeypatch, handler)
    assert "wallet ₹50.00" in await providers.check_sms(SMS)


# ----- WhatsApp linked by QR ----------------------------------------------------

QR = {"mode": "qr", "organization_id": "7", "phone": "919800000001"}


def test_qr_linked_whatsapp_needs_no_cloud_api_fields():
    assert missing_fields("whatsapp", QR) == []
    assert missing_fields("whatsapp", {}) != []


@pytest.mark.asyncio
async def test_qr_whatsapp_sends_through_bridge(monkeypatch):
    from api.services.channel_campaigns import whatsapp_agent

    calls = []

    async def fake_send(organization_id, to_phone, text, *, sender, chat_jid=None):
        calls.append((organization_id, to_phone, text, sender))
        return "wamid-1"

    monkeypatch.setattr(whatsapp_agent, "send_and_record", fake_send)
    assert (
        await providers.send_whatsapp(QR, "+91 97183 04492", "Hi", "Priya") == "wamid-1"
    )
    assert calls == [(7, "+91 97183 04492", "Hi", "campaign")]


@pytest.mark.asyncio
async def test_qr_bridge_down_is_a_retryable_error(monkeypatch):
    from api.services.channel_campaigns import whatsapp_qr

    monkeypatch.setenv("WHATSAPP_BRIDGE_TOKEN", "t")
    monkeypatch.setenv("WHATSAPP_BRIDGE_URL", "http://127.0.0.1:9")
    with pytest.raises(providers.SendError) as info:
        await whatsapp_qr.status(7)
    assert info.value.permanent is False


@pytest.mark.asyncio
async def test_check_email_logs_in_without_sending(monkeypatch):
    calls = []

    class FakeSMTP:
        def __init__(self, host, port, timeout):
            calls.append(("connect", host, port))

        def ehlo(self):
            pass

        def has_extn(self, name):
            return name == "starttls"

        def starttls(self):
            calls.append(("starttls",))

        def login(self, user, password):
            calls.append(("login", user))

        def send_message(self, message):  # pragma: no cover - must not happen
            calls.append(("send",))

        def close(self):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    monkeypatch.setattr(providers.smtplib, "SMTP", FakeSMTP)
    config = {
        "host": "smtp.gmail.com",
        "port": "587",
        "username": "me@example.com",
        "password": "app-pass",
        "from_email": "me@example.com",
    }
    text = await providers.check_email(config)
    assert "Logged in to smtp.gmail.com" in text
    assert ("starttls",) in calls and ("login", "me@example.com") in calls
    assert ("send",) not in calls

    def refuse(self, user, password):
        raise providers.smtplib.SMTPAuthenticationError(535, b"bad")

    monkeypatch.setattr(FakeSMTP, "login", refuse)
    with pytest.raises(providers.SendError, match="app password"):
        await providers.check_email(config)
