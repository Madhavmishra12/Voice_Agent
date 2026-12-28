import io
import wave

import pytest

from api.services.telephony.providers.plivo.provider import PlivoProvider
from api.services.telephony.providers.plivo.ringback import ringback_wav


def _provider() -> PlivoProvider:
    return PlivoProvider(
        {
            "auth_id": "MAXXXXXXXXXXXXXXXXXX",
            "auth_token": "token",
            "from_numbers": ["912200000000"],
        }
    )


async def _xml(monkeypatch, rings: str | None) -> str:
    if rings is None:
        monkeypatch.delenv("INBOUND_RING_COUNT", raising=False)
    else:
        monkeypatch.setenv("INBOUND_RING_COUNT", rings)
    response = await _provider().start_inbound_stream(
        websocket_url="wss://example.test/ws",
        workflow_run_id=7,
        normalized_data=None,
        backend_endpoint="https://example.test",
    )
    return response.body.decode()


@pytest.mark.asyncio
async def test_inbound_call_rings_twice_before_stream(monkeypatch):
    xml = await _xml(monkeypatch, None)
    assert (
        '<Play loop="2">https://example.test/api/v1/telephony/plivo/ringback.wav</Play>'
        in xml
    )
    assert xml.index("<PreAnswer>") < xml.index("<Stream")


@pytest.mark.asyncio
async def test_ringing_can_be_turned_off(monkeypatch):
    xml = await _xml(monkeypatch, "0")
    assert "PreAnswer" not in xml and "<Stream" in xml


def test_ringback_is_one_three_second_cycle():
    with wave.open(io.BytesIO(ringback_wav())) as audio:
        assert audio.getframerate() == 8000
        assert audio.getnframes() == 3 * 8000
