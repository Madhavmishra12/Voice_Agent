"""Client for the local WhatsApp Web (QR) bridge in ``whatsapp-bridge/``.

The bridge links a workspace to a WhatsApp account by scanning a QR code, the
way WhatsApp Web does. It is unofficial and meant for testing: WhatsApp can ban
numbers that send bulk or unsolicited messages this way. Production sending
should use the WhatsApp Cloud API.
"""

import os

import httpx

from api.services.channel_campaigns.providers import SendError

BRIDGE_TIMEOUT = httpx.Timeout(45.0, connect=3.0)
QR_MODE = "qr"


def _bridge() -> tuple[str, str]:
    url = os.getenv("WHATSAPP_BRIDGE_URL", "http://127.0.0.1:8790").rstrip("/")
    token = os.getenv("WHATSAPP_BRIDGE_TOKEN", "")
    if not token:
        raise SendError("The WhatsApp QR bridge is not set up on this server.")
    return url, token


async def _call(method: str, path: str, body: dict | None = None) -> dict:
    url, token = _bridge()
    try:
        async with httpx.AsyncClient(timeout=BRIDGE_TIMEOUT) as client:
            response = await client.request(
                method, f"{url}{path}", json=body, headers={"X-Bridge-Token": token}
            )
    except httpx.HTTPError as exc:
        raise SendError(
            "The WhatsApp QR bridge is not running. Restart the backend services.",
            permanent=False,
        ) from exc
    data = response.json() if response.content else {}
    if response.status_code >= 400:
        raise SendError(
            data.get("error") or f"WhatsApp bridge error {response.status_code}",
            permanent=response.status_code < 500,
        )
    return data


async def status(organization_id: int) -> dict:
    return await _call("GET", f"/sessions/{organization_id}")


async def start(organization_id: int) -> dict:
    return await _call("POST", f"/sessions/{organization_id}/start")


async def logout(organization_id: int) -> dict:
    return await _call("POST", f"/sessions/{organization_id}/logout")


async def send(
    organization_id: int, to_phone: str, text: str, jid: str | None = None
) -> str:
    """Send text; ``jid`` (the chat address from an incoming message) wins over the number."""
    data = await _call(
        "POST",
        f"/sessions/{organization_id}/send",
        {"to": to_phone, "text": text, "jid": jid},
    )
    return str(data.get("id", ""))


def is_qr_config(config: dict) -> bool:
    return (config or {}).get("mode") == QR_MODE


async def typing(organization_id: int, jid: str | None, on: bool = True) -> None:
    """Show or clear "typing…" in a chat. Cosmetic, so failures are ignored."""
    if not jid:
        return
    try:
        await _call(
            "POST", f"/sessions/{organization_id}/typing", {"jid": jid, "typing": on}
        )
    except SendError:
        pass
