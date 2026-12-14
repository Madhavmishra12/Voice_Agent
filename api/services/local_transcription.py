"""Transcribe uploaded audio with the organization's own provider keys.

Looks through the organization's configured services (STT first, then LLM,
realtime and embeddings) for a key from a provider with a file-transcription
API: OpenAI, Deepgram, Sarvam or Google (Gemini).
"""

from __future__ import annotations

import base64

import httpx
from fastapi import HTTPException

from api.services.configuration.ai_model_configuration import (
    get_resolved_ai_model_configuration,
)

_TIMEOUT = httpx.Timeout(60.0)


def _key(value) -> str | None:
    if isinstance(value, list):
        return value[0] if value else None
    return value or None


def _provider_name(cfg) -> str:
    provider = getattr(cfg, "provider", "")
    return str(getattr(provider, "value", provider)).lower()


def _find_credentials(effective) -> tuple[str, str] | None:
    """Return (kind, api_key) for the first usable provider."""
    candidates = [
        getattr(effective, name, None)
        for name in ("stt", "llm", "realtime", "embeddings")
    ]
    for cfg in candidates:
        if cfg is None or getattr(cfg, "base_url", None):
            # Skip custom OpenAI-compatible endpoints; they may lack /audio.
            if cfg is None or _provider_name(cfg) != "deepgram":
                continue
        name = _provider_name(cfg)
        api_key = _key(getattr(cfg, "api_key", None))
        if not api_key:
            continue
        if name.startswith("openai") and "azure" not in name:
            return "openai", api_key
        if name.startswith("deepgram"):
            return "deepgram", api_key
        if name.startswith("sarvam"):
            return "sarvam", api_key
        if name in {"google", "google_realtime", "gemini"}:
            return "google", api_key
    return None


async def _openai(audio, filename, content_type, language, api_key) -> str:
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        data = {"model": "gpt-4o-mini-transcribe"}
        if language:
            data["language"] = language.split("-")[0]
        r = await client.post(
            "https://api.openai.com/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {api_key}"},
            files={"file": (filename, audio, content_type)},
            data=data,
        )
        r.raise_for_status()
        return r.json().get("text", "")


async def _deepgram(audio, filename, content_type, language, api_key) -> str:
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        r = await client.post(
            "https://api.deepgram.com/v1/listen",
            params={
                "model": "nova-3",
                "smart_format": "true",
                "language": language or "en",
            },
            headers={"Authorization": f"Token {api_key}", "Content-Type": content_type},
            content=audio,
        )
        r.raise_for_status()
        alts = r.json()["results"]["channels"][0]["alternatives"]
        return alts[0].get("transcript", "") if alts else ""


async def _sarvam(audio, filename, content_type, language, api_key) -> str:
    lang = language or "unknown"
    if lang != "unknown" and "-" not in lang:
        lang = f"{lang}-IN"
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        r = await client.post(
            "https://api.sarvam.ai/speech-to-text",
            headers={"api-subscription-key": api_key},
            files={"file": (filename, audio, content_type)},
            data={"model": "saarika:v2.5", "language_code": lang},
        )
        r.raise_for_status()
        return r.json().get("transcript", "")


async def _google(audio, filename, content_type, language, api_key) -> str:
    body = {
        "contents": [
            {
                "parts": [
                    {
                        "text": "Transcribe this audio exactly. Reply with only the transcript."
                        + (f" The language is {language}." if language else "")
                    },
                    {
                        "inline_data": {
                            "mime_type": content_type or "audio/wav",
                            "data": base64.b64encode(audio).decode(),
                        }
                    },
                ]
            }
        ]
    }
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        r = await client.post(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
            headers={"x-goog-api-key": api_key},
            json=body,
        )
        r.raise_for_status()
        parts = r.json()["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts).strip()


_HANDLERS = {
    "openai": _openai,
    "deepgram": _deepgram,
    "sarvam": _sarvam,
    "google": _google,
}


async def transcribe_audio(
    *,
    organization_id: int | None,
    audio_data: bytes,
    filename: str,
    content_type: str,
    language: str = "en",
) -> dict:
    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    creds = _find_credentials(resolved.effective)
    if creds is None:
        raise HTTPException(
            status_code=400,
            detail=(
                "Auto-transcription needs an OpenAI, Deepgram, Sarvam or Google "
                "key in Model Configurations. You can type the transcript instead."
            ),
        )
    kind, api_key = creds
    transcript = await _HANDLERS[kind](
        audio_data, filename, content_type, language, api_key
    )
    return {"transcript": transcript.strip(), "provider": kind}
