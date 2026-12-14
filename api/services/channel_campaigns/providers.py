"""Provider adapters. Each returns the provider's message/post id or raises SendError."""

import asyncio
import re
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

import httpx

GRAPH_API = "https://graph.facebook.com/v21.0"
X_API = "https://api.x.com/2"
TWILIO_API = "https://api.twilio.com/2010-04-01"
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


def _send_smtp(config: dict, to_email: str, subject: str, body: str) -> str:
    message = EmailMessage()
    from_email = config["from_email"]
    message["From"] = formataddr((config.get("from_name") or "", from_email))
    message["To"] = to_email
    message["Subject"] = subject
    message_id = make_msgid(domain=from_email.split("@")[-1])
    message["Message-ID"] = message_id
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


async def send_email(config: dict, to_email: str, subject: str, body: str) -> str:
    return await asyncio.to_thread(_send_smtp, config, to_email, subject, body)


# ----- SMS (Twilio) ---------------------------------------------------------------


async def send_sms(config: dict, to_phone: str, body: str) -> str:
    url = f"{TWILIO_API}/Accounts/{config['account_sid']}/Messages.json"
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            url,
            auth=(config["account_sid"], config["auth_token"]),
            data={"To": e164(to_phone), "From": config["from_number"], "Body": body},
        )
    if response.status_code >= 400:
        raise _http_error(response, "Twilio")
    return str(response.json().get("sid", ""))


# ----- WhatsApp (Meta Cloud API) ----------------------------------------------------


async def send_whatsapp(
    config: dict, to_phone: str, body: str, contact_name: str
) -> str:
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


async def post_x(config: dict, text: str) -> str:
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
        response = await client.post(
            f"{X_API}/tweets",
            headers={"Authorization": f"Bearer {config['access_token']}"},
            json={"text": text},
        )
    if response.status_code >= 400:
        raise _http_error(response, "X")
    return str((response.json().get("data") or {}).get("id", ""))
