"""Tests for public demo access and server-side session expiry."""

from datetime import UTC, datetime, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketState

from api.routes import public_demo, webrtc_signaling

app = FastAPI()
app.include_router(public_demo.router, prefix="/api/v1")
client = TestClient(app, raise_server_exceptions=False)


def test_public_demo_start_rejects_other_origins(monkeypatch):
    called = False

    async def _enabled():
        return True

    async def _start(**_kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(public_demo, "is_public_demo_enabled", _enabled)
    monkeypatch.setattr(public_demo, "start_public_demo_session", _start)

    response = client.post(
        "/api/v1/public/demo/start", headers={"Origin": "https://attacker.example"}
    )

    assert response.status_code == 403
    assert not called


def test_public_demo_start_only_returns_ephemeral_session_data(monkeypatch):
    captured = {}

    async def _enabled():
        return True

    async def _start(**kwargs):
        captured.update(kwargs)
        return {
            "session_token": "emb_session_ephemeral",
            "workflow_id": 1,
            "workflow_run_id": 55,
            "expires_at": datetime.now(UTC) + timedelta(seconds=60),
            "duration_seconds": 60,
            "turn_enabled": False,
            "force_turn_relay": False,
            "language_code": kwargs["language_code"],
        }

    monkeypatch.setattr(public_demo, "is_public_demo_enabled", _enabled)
    monkeypatch.setattr(public_demo, "start_public_demo_session", _start)

    response = client.post(
        "/api/v1/public/demo/start",
        headers={"Origin": public_demo.DEMO_PUBLIC_ORIGIN},
        json={"language_code": "ta-IN"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["session_token"] == "emb_session_ephemeral"
    assert data["duration_seconds"] == 60
    assert data["language_code"] == "ta-IN"
    assert captured["language_code"] == "ta-IN"
    assert "api_key" not in data
    assert "provider_key" not in data


def test_public_demo_start_rejects_unsupported_language_before_creating_session(
    monkeypatch,
):
    called = False

    async def _enabled():
        return True

    async def _start(**_kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(public_demo, "is_public_demo_enabled", _enabled)
    monkeypatch.setattr(public_demo, "start_public_demo_session", _start)

    response = client.post(
        "/api/v1/public/demo/start",
        headers={"Origin": public_demo.DEMO_PUBLIC_ORIGIN},
        json={"language_code": "xx-XX"},
    )

    assert response.status_code == 422
    assert not called


def test_demo_signaling_socket_closes_when_token_is_expired():
    class _Socket:
        application_state = WebSocketState.CONNECTED
        closed = None

        async def close(self, *, code: int, reason: str):
            self.closed = (code, reason)
            self.application_state = WebSocketState.DISCONNECTED

    socket = _Socket()

    import asyncio

    asyncio.run(
        webrtc_signaling.close_public_signaling_at_expiry(
            socket, datetime.now(UTC) - timedelta(seconds=1)
        )
    )

    assert socket.closed == (1008, "Session expired")


def test_demo_visitor_limit_uses_a_pseudonymous_ip_key(monkeypatch):
    from api.services.workflow import public_demo_limiter as limiter

    monkeypatch.setattr(limiter, "DATABASE_URL", "test-only-stable-secret")
    key = limiter._visitor_key("203.0.113.9", "2026-12-03")

    assert "203.0.113.9" not in key
    assert key.startswith("fcoused_demo:visitor:2026-12-03:")
