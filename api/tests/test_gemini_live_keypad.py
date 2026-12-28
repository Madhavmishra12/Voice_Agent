from unittest.mock import AsyncMock

import pytest
from pipecat.audio.dtmf.types import KeypadEntry
from pipecat.frames.frames import InputDTMFFrame

from api.services.pipecat.realtime.gemini_live import DograhGeminiLiveLLMService


def _service():
    return DograhGeminiLiveLLMService(
        api_key="test-key",
        settings=DograhGeminiLiveLLMService.Settings(model="gemini-3.8-live"),
    )


@pytest.mark.asyncio
async def test_keypad_press_is_sent_to_gemini_as_caller_turn():
    service = _service()
    service._session = object()
    service._create_single_response = AsyncMock()

    await service._send_keypad_press(InputDTMFFrame(button=KeypadEntry.ONE))

    messages = service._create_single_response.await_args.args[0]
    assert messages == [
        {"role": "user", "content": "[The caller pressed 1 on their phone keypad]"}
    ]


@pytest.mark.asyncio
async def test_keypad_press_before_session_is_ignored():
    service = _service()
    service._session = None
    service._create_single_response = AsyncMock()

    await service._send_keypad_press(InputDTMFFrame(button=KeypadEntry.TWO))

    service._create_single_response.assert_not_awaited()
