"""Provider adapters. Each returns the provider's message/post id or raises SendError."""

import asyncio
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

import httpx

GRAPH_API = "https://graph.facebook.com/v21.0"
LINKEDIN_API = "https://api.linkedin.com/rest"
# LinkedIn's versioned REST API wants a YYYYMM version it still supports
# (about a year back). Move this forward when LinkedIn retires it.
LINKEDIN_VERSION = "202611"
_LINKEDIN_AUTHOR = re.compile(r"^urn:li:(organization|person):[A-Za-z0-9_-]+$")
FAST2SMS_API = "https://www.fast2sms.com/dev"
HTTP_TIMEOUT = httpx.Timeout(20.0)


class SendError(Exception):
    """A send that failed; ``permanent`` failures are not retried."""

    def __init__(self, message: str, permanent: bool = True):
        super().__init__(message)
        self.permanent = permanent


def _http_error(response: httpx.Response, provider: str) -> SendError:
    detail = ""
    try:
        body = response.json()
        error = body.get("error") if isinstance(body, dict) else None
        if isinstance(error, dict):
            detail = error.get("message") or ""
        elif isinstance(body, dict):
            detail = (
                body.get("detail") or body.get("message") or body.get("title") or ""
            )
    except ValueError:
        detail = response.text[:200]
    transient = response.status_code == 429 or response.status_code >= 500
    return SendError(
        f"{provider} returned {response.status_code}: {detail or 'request failed'}",
        permanent=not transient,
    )


LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def e164(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    return f"+{digits}" if digits else ""


# ----- Email --------------------------------------------------------------------


def _send_smtp(
    config: dict,
    to_email: str,
    subject: str,
    body: str,
    in_reply_to: str | None = None,
) -> str:
    message = EmailMessage()
    from_email = config["from_email"]
    message["From"] = formataddr((config.get("from_name") or "", from_email))
    message["To"] = to_email
    message["Subject"] = subject
    message_id = make_msgid(domain=from_email.split("@")[-1])
    message["Message-ID"] = message_id
    if in_reply_to:
        # Threads the reply under the lead's email in their mail app.
        message["In-Reply-To"] = in_reply_to
        message["References"] = in_reply_to
    message.set_content(body)
    port = int(config.get("port") or 587)
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(config["host"], port, timeout=20)
        else:
            server = smtplib.SMTP(config["host"], port, timeout=20)
            server.ehlo()
            if server.has_extn("starttls"):
                server.starttls()
                server.ehlo()
            elif config["host"] not in LOCAL_HOSTS:
                # Never send the SMTP password over an unencrypted link.
                server.close()
                raise SendError(
                    "This email server does not support encryption (STARTTLS). "
                    "Use port 465 or 587."
                )
        with server:
            server.login(config["username"], config["password"])
            server.send_message(message)
    except smtplib.SMTPAuthenticationError as exc:
        raise SendError(
            "Email login failed. Check the SMTP username and password."
        ) from exc
    except smtplib.SMTPRecipientsRefused as exc:
        raise SendError(f"The email address {to_email} was refused.") from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise SendError(f"Email could not be sent: {exc}", permanent=False) from exc
    return message_id


def _smtp_login(config: dict) -> None:
    """Connect, encrypt and log in, then hang up. Sends nothing."""
    port = int(config.get("port") or 587)
    try:
        if port == 465:
            server = smtplib.SMTP_SSL(config["host"], port, timeout=20)
        else:
            server = smtplib.SMTP(config["host"], port, timeout=20)
            server.ehlo()
            if not server.has_extn("starttls") and config["host"] not in LOCAL_HOSTS:
                server.close()
                raise SendError(
                    "This email server does not support encryption (STARTTLS). "
                    "Use port 465 or 587."
                )
            if server.has_extn("starttls"):
                server.starttls()
                server.ehlo()
        with server:
            server.login(config["username"], config["password"])
    except smtplib.SMTPAuthenticationError as exc:
        hint = (
            " Gmail needs an app password (Google account → Security → App passwords), "
            "not your normal password."
            if "gmail" in str(config.get("host", "")).lower()
            else ""
        )
        raise SendError(
            "Email login failed. Check the SMTP username and password." + hint
        ) from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise SendError(
            f"Could not reach {config['host']}:{port}: {exc}", permanent=False
        ) from exc


async def check_email(config: dict) -> str:
    await asyncio.to_thread(_smtp_login, config)
    return (
        f"Logged in to {config['host']} as {config['username']} · "
        f"sending from {config['from_email']}"
    )


async def send_email(
    config: dict,
    to_email: str,
    subject: str,
    body: str,
    in_reply_to: str | None = None,
) -> str:
    return await asyncio.to_thread(
        _send_smtp, config, to_email, subject, body, in_reply_to
    )


# ----- SMS (Fast2SMS, India) ---------------------------------------------------------


def indian_mobile(phone: str) -> str:
    """10-digit Indian mobile number, as Fast2SMS expects."""
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) != 10 or digits[0] not in "6789":
        raise SendError("Fast2SMS sends only to Indian mobile numbers.")
    return digits


# Fast2SMS status codes that need an action in the Fast2SMS account.
_FAST2SMS_HELP = {
    999: "Fast2SMS turns on API sending only after one recharge of ₹100 or more. "
    "Free sign-up credit does not count. Recharge in Fast2SMS (Add Amount), then try again.",
    416: "Your Fast2SMS wallet balance is too low. Recharge in Fast2SMS (Add Amount).",
    412: "Fast2SMS rejected the API key. Copy it again from Fast2SMS → Settings → API Key.",
    413: "This Fast2SMS API key is disabled. Turn on API Access in Fast2SMS → Settings → API Key.",
    430: "This Fast2SMS API key is disabled or was reset. Paste the current key.",
    428: "Quick SMS is turned off. Turn on Quick API Access in Fast2SMS → Settings → API Key.",
    998: "Quick SMS is blocked on this Fast2SMS account. Use DLT: add your sender ID and template ID.",
    432: "Fast2SMS blocks requests from this server's IP. Allow it in Fast2SMS → API Security.",
    427: "This number is on Fast2SMS's do-not-disturb list.",
    424: "Fast2SMS does not recognise this DLT template ID.",
    406: "Fast2SMS does not recognise this DLT sender ID.",
}


def _fast2sms_error(response: httpx.Response) -> SendError:
    code = None
    try:
        body = response.json()
        detail = body.get("message") if isinstance(body, dict) else ""
        if isinstance(detail, list):
            detail = "; ".join(str(item) for item in detail)
        if isinstance(body, dict):
            try:
                code = int(body.get("status_code"))
            except (TypeError, ValueError):
                code = None
    except ValueError:
        detail = response.text[:200]
    transient = response.status_code == 429 or response.status_code >= 500
    if code in _FAST2SMS_HELP:
        return SendError(_FAST2SMS_HELP[code], permanent=not transient)
    return SendError(
        f"Fast2SMS returned {response.status_code}: {detail or 'request failed'}",
        permanent=not transient,
    )


async def send_sms(config: dict, to_phone: str, body: str) -> str:
    """Quick SMS by default; DLT route once sender ID and template ID are set."""
    number = indian_mobile(to_phone)
    sender_id = (config.get("sender_id") or "").strip()
    message_id = (config.get("dlt_message_id") or "").strip()
    if sender_id and message_id:
        payload = {
            "route": "dlt",
            "sender_id": sender_id,
            "message": message_id,
            "variables_values": body.strip(),
            "numbers": number,
        }
    else:
        payload = {"route": "q", "message": body, "numbers": number}
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            f"{FAST2SMS_API}/bulkV2",
            headers={"authorization": config["api_key"]},
            json=payload,
        )
    data = response.json() if response.content else {}
    if response.status_code >= 400 or not data.get("return"):
        raise _fast2sms_error(response)
    return str(data.get("request_id", ""))


async def check_sms(config: dict) -> str:
    """Confirm the key works by reading the wallet balance; sends nothing."""
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            f"{FAST2SMS_API}/wallet", headers={"authorization": config["api_key"]}
        )
    data = response.json() if response.content else {}
    if response.status_code >= 400 or str(data.get("return")).lower() != "true":
        raise _fast2sms_error(response)
    mode = (
        "DLT"
        if (config.get("sender_id") and config.get("dlt_message_id"))
        else "Quick SMS"
    )
    return f"Fast2SMS connected · wallet ₹{float(data.get('wallet', 0)):.2f} · sending as {mode}"


# ----- WhatsApp (Meta Cloud API) ----------------------------------------------------


async def send_whatsapp(
    config: dict, to_phone: str, body: str, contact_name: str
) -> str:
    if config.get("mode") == "qr":
        from api.services.channel_campaigns import whatsapp_agent

        return await whatsapp_agent.send_and_record(
            int(config["organization_id"]), to_phone, body, sender="campaign"
        )
    to = re.sub(r"\D", "", to_phone or "")
    template = (config.get("template_name") or "").strip()
    if template:
        payload = {
            "messaging_product": "whatsapp",
            "to": to,
            "type": "template",
            "template": {
                "name": template,
                "language": {"code": (config.get("template_language") or "en").strip()},
                "components": [
                    {
                        "type": "body",
                        "parameters": [
                            {"type": "text", "text": contact_name or "there"}
                        ],
                    }
                ],
            },
        }
    else:
        payload = {
            "messaging_product": "whatsapp",
            "to": to,
            "type": "text",
            "text": {"body": body},
        }
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            f"{GRAPH_API}/{config['phone_number_id']}/messages",
            headers={"Authorization": f"Bearer {config['access_token']}"},
            json=payload,
        )
    if response.status_code >= 400:
        raise _http_error(response, "WhatsApp")
    messages = response.json().get("messages") or [{}]
    return str(messages[0].get("id", ""))


async def check_whatsapp(config: dict) -> str:
    """Confirm the phone number ID and token by reading the number; sends nothing."""
    if config.get("mode") == "qr":
        from api.services.channel_campaigns import whatsapp_qr

        state = await whatsapp_qr.status(int(config["organization_id"]))
        if state.get("status") != "connected":
            raise SendError(
                "WhatsApp is not linked. Click Scan QR and scan the code again."
            )
        return f"WhatsApp linked by QR · +{state.get('phone') or 'number'}"
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.get(
            f"{GRAPH_API}/{config['phone_number_id']}",
            params={"fields": "display_phone_number,verified_name,quality_rating"},
            headers={"Authorization": f"Bearer {config['access_token']}"},
        )
    if response.status_code >= 400:
        raise _http_error(response, "WhatsApp")
    data = response.json()
    return (
        f"WhatsApp connected · {data.get('verified_name') or 'business'} "
        f"({data.get('display_phone_number') or 'number'})"
    )


# ----- Social posts -------------------------------------------------------------------


async def post_facebook(config: dict, message: str, image_url: str | None) -> str:
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        if image_url:
            response = await client.post(
                f"{GRAPH_API}/{config['page_id']}/photos",
                data={
                    "url": image_url,
                    "caption": message,
                    "access_token": config["page_access_token"],
                },
            )
        else:
            response = await client.post(
                f"{GRAPH_API}/{config['page_id']}/feed",
                data={"message": message, "access_token": config["page_access_token"]},
            )
    if response.status_code >= 400:
        raise _http_error(response, "Facebook")
    body = response.json()
    return str(body.get("post_id") or body.get("id") or "")


async def post_instagram(config: dict, caption: str, image_url: str | None) -> str:
    if not image_url:
        raise SendError("Instagram posts need an image URL. Add one to the campaign.")
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        container = await client.post(
            f"{GRAPH_API}/{config['ig_user_id']}/media",
            data={
                "image_url": image_url,
                "caption": caption,
                "access_token": config["access_token"],
            },
        )
        if container.status_code >= 400:
            raise _http_error(container, "Instagram")
        creation_id = container.json().get("id")
        published = await client.post(
            f"{GRAPH_API}/{config['ig_user_id']}/media_publish",
            data={"creation_id": creation_id, "access_token": config["access_token"]},
        )
    if published.status_code >= 400:
        raise _http_error(published, "Instagram")
    return str(published.json().get("id", ""))


async def post_linkedin(config: dict, text: str) -> str:
    author = str(config.get("author_urn") or "").strip()
    if not _LINKEDIN_AUTHOR.match(author):
        raise SendError(
            "LinkedIn author must look like urn:li:organization:123 or urn:li:person:abc."
        )
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            f"{LINKEDIN_API}/posts",
            headers={
                "Authorization": f"Bearer {config['access_token']}",
                "LinkedIn-Version": LINKEDIN_VERSION,
                "X-Restli-Protocol-Version": "2.0.0",
            },
            json={
                "author": author,
                "commentary": text,
                "visibility": "PUBLIC",
                "distribution": {
                    "feedDistribution": "MAIN_FEED",
                    "targetEntities": [],
                    "thirdPartyDistributionChannels": [],
                },
                "lifecycleState": "PUBLISHED",
                "isReshareDisabledByAuthor": False,
            },
        )
    if response.status_code >= 400:
        raise _http_error(response, "LinkedIn")
    # LinkedIn returns the new post's URN in a header, not the body.
    return response.headers.get("x-restli-id", "")
