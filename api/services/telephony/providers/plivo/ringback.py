"""Ring tone played to inbound callers before the agent answers.

Plivo plays it as early media inside ``<PreAnswer>``, so the caller hears a
normal phone ring and the call is answered only when the ringing ends.
"""

import io
import math
import os
import struct
import wave
from functools import lru_cache

_RATE = 8000
# Indian ring-back cadence: 0.4s on, 0.2s off, 0.4s on, 2.0s off; 400 Hz tone
# amplitude-modulated at 25 Hz.
_CADENCE = ((0.4, True), (0.2, False), (0.4, True), (2.0, False))
RING_PATH = "/plivo/ringback.wav"


def inbound_ring_count() -> int:
    """Rings before answering, from INBOUND_RING_COUNT (0 answers at once)."""
    try:
        return max(0, min(int(os.getenv("INBOUND_RING_COUNT", "2")), 6))
    except ValueError:
        return 2


@lru_cache(maxsize=1)
def ringback_wav() -> bytes:
    """One ring cycle as 8 kHz 16-bit mono WAV."""
    frames = bytearray()
    t = 0
    for seconds, on in _CADENCE:
        for _ in range(int(seconds * _RATE)):
            sample = 0.0
            if on:
                x = t / _RATE
                sample = math.sin(2 * math.pi * 400 * x) * (
                    0.5 + 0.5 * math.sin(2 * math.pi * 25 * x)
                )
            frames += struct.pack("<h", int(sample * 9000))
            t += 1
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(_RATE)
        out.writeframes(bytes(frames))
    return buffer.getvalue()


def preanswer_xml(backend_endpoint: str) -> str:
    """The ``<PreAnswer>`` block that rings the caller, or "" when disabled."""
    rings = inbound_ring_count()
    if not rings:
        return ""
    url = f"{backend_endpoint}/api/v1/telephony{RING_PATH}"
    return f'\n    <PreAnswer>\n        <Play loop="{rings}">{url}</Play>\n    </PreAnswer>'
