"""Inbox for email and SMS: every message sent, and email replies.

WhatsApp has its own agent module (``whatsapp_agent``). Email and SMS
messages are stored in the same conversation table with their channel, so
each channel's Inbox lists its own conversations.

Email replies are read from the sending mailbox over IMAP, read-only. Only
messages that answer an email this app sent (matched on In-Reply-To /
References) are imported; the rest of the mailbox is never stored.
"""

from __future__ import annotations

import asyncio
import email
import imaplib
import re
import time
from datetime import UTC, datetime, timedelta
from email import policy
from email.utils import parseaddr
from typing import Any

from loguru import logger

from api.db import db_client
from api.services.channel_campaigns import providers
from api.services.channel_campaigns.providers import SendError

INBOX_CHANNELS = ("bulk_email", "bulk_sms")
SYNC_INTERVAL_SECONDS = 45
SYNC_LOOKBACK_DAYS = 14
MAX_HEADERS_SCANNED = 400
_last_sync: dict[int, float] = {}
_sync_locks: dict[int, asyncio.Lock] = {}


def contact_key(channel: str, address: str) -> str:
    """How a contact is stored: lower-case email, or phone digits with 91."""
    if channel == "bulk_email":
        return (address or "").strip().lower()
    digits = re.sub(r"\D", "", address or "")
    return f"91{digits}" if len(digits) == 10 else digits


async def _config(organization_id: int, channel: str) -> dict:
    connection = await db_client.get_channel_connection(organization_id, channel)
    if connection is None:
        raise SendError("Connect this channel first.")
    return dict(connection.config or {})


async def _crm_contact(organization_id: int, channel: str, key: str):
    if channel == "bulk_email":
        return await db_client.find_crm_contact_by_email(organization_id, key)
    return await db_client.find_crm_contact_by_phone(organization_id, key)


async def record_outbound(
    organization_id: int,
    channel: str,
    to: str,
    body: str,
    *,
    sender: str,
    subject: str | None = None,
    provider_message_id: str | None = None,
    contact=None,
) -> None:
    """Store a sent email or SMS so it shows in that channel's Inbox."""
    key = contact_key(channel, to)
    if not key:
        return
    if contact is None:
        contact = await _crm_contact(organization_id, channel, key)
    await db_client.add_whatsapp_message(
        organization_id,
        channel=channel,
        contact_phone=key,
        contact_name=getattr(contact, "name", None) or None,
        direction="out",
        sender=sender,
        subject=(subject or None) and subject[:300],
        body=body[:20000],
        provider_message_id=provider_message_id or None,
        crm_contact_id=getattr(contact, "id", None),
    )


async def send_reply(
    organization_id: int,
    channel: str,
    contact: str,
    text: str,
    subject: str | None = None,
) -> None:
    """A person in the team answers a conversation from the Inbox."""
    if channel not in INBOX_CHANNELS:
        raise SendError("This channel has no inbox.")
    key = contact_key(channel, contact)
    config = await _config(organization_id, channel)
    if channel == "bulk_sms":
        message_id = await providers.send_sms(config, key, text)
        await record_outbound(
            organization_id,
            channel,
            key,
            text,
            sender="human",
            provider_message_id=message_id,
        )
        return
    history = await db_client.list_whatsapp_messages(
        organization_id, key, limit=50, channel=channel
    )
    last_subject = next((m.subject for m in reversed(history) if m.subject), None)
    last_in = next((m for m in reversed(history) if m.direction == "in"), None) or (
        history[-1] if history else None
    )
    if subject and subject.strip():
        subject = subject.strip()[:300]
    elif last_subject:
        subject = (
            last_subject
            if last_subject.lower().startswith("re:")
            else f"Re: {last_subject}"
        )
    else:
        subject = "Message from our team"
    message_id = await providers.send_email(
        config,
        key,
        subject,
        text,
        in_reply_to=last_in.provider_message_id if last_in else None,
    )
    await record_outbound(
        organization_id,
        channel,
        key,
        text,
        sender="human",
        subject=subject,
        provider_message_id=message_id,
    )


# ----- Email replies over IMAP ------------------------------------------------


def imap_host(config: dict) -> str | None:
    """The mailbox to read replies from, or None for send-only services."""
    if config.get("imap_host"):
        return str(config["imap_host"]).strip()
    host = str(config.get("host") or "").strip().lower()
    if host in ("smtp.gmail.com", "smtp.googlemail.com"):
        return "imap.gmail.com"
    if host in ("smtp.office365.com", "smtp-mail.outlook.com"):
        return "outlook.office365.com"
    if "brevo" in host or "sendinblue" in host or "amazonaws.com" in host:
        return None  # sending services without a mailbox
    if host.startswith("smtp."):
        return "imap." + host[len("smtp.") :]
    return None


def _ids(value: str | None) -> list[str]:
    return re.findall(r"<[^<>\s]+>", value or "")


_QUOTE_START = re.compile(
    r"^(On .{5,200} wrote:|-{2,}\s*Original Message|From: .+|Sent from my )",
    re.IGNORECASE,
)


def reply_text(message: email.message.EmailMessage) -> str:
    """The new text of a reply, without the quoted earlier email."""
    part = message.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    text = part.get_content()
    if part.get_content_type() == "text/html":
        text = re.sub(r"(?is)<(script|style).*?</\1>", "", text)
        text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
        text = re.sub(r"<[^>]+>", "", text)
    lines: list[str] = []
    for line in text.replace("\r\n", "\n").split("\n"):
        if line.lstrip().startswith(">") or _QUOTE_START.match(line.strip()):
            break
        lines.append(line)
    return "\n".join(lines).strip()


def _fetch_replies(config: dict, host: str, sent_ids: set[str]) -> list[dict]:
    since = (datetime.now(UTC) - timedelta(days=SYNC_LOOKBACK_DAYS)).strftime(
        "%d-%b-%Y"
    )
    found: list[dict] = []
    with imaplib.IMAP4_SSL(host, 993, timeout=20) as imap:
        imap.login(config["username"], config["password"])
        imap.select("INBOX", readonly=True)  # never marks anything as read
        status, data = imap.search(None, "SINCE", since)
        if status != "OK" or not data or not data[0]:
            return found
        numbers = data[0].split()[-MAX_HEADERS_SCANNED:]
        status, headers = imap.fetch(
            b",".join(numbers),
            "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID IN-REPLY-TO REFERENCES)])",
        )
        wanted: list[bytes] = []
        for item in headers or []:
            if not isinstance(item, tuple):
                continue
            head = email.message_from_bytes(item[1], policy=policy.default)
            related = _ids(head.get("In-Reply-To")) + _ids(head.get("References"))
            if any(ref in sent_ids for ref in related):
                wanted.append(item[0].split()[0])
        for number in wanted:
            status, parts = imap.fetch(number, "(BODY.PEEK[])")
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None)
            if not raw:
                continue
            message = email.message_from_bytes(raw, policy=policy.default)
            related = _ids(message.get("In-Reply-To")) + _ids(message.get("References"))
            original = next((ref for ref in reversed(related) if ref in sent_ids), None)
            message_id = (_ids(message.get("Message-ID")) or [None])[0]
            if not original or not message_id:
                continue
            name, address = parseaddr(str(message.get("From") or ""))
            found.append(
                {
                    "original": original,
                    "message_id": message_id,
                    "from_name": name or None,
                    "from_email": address.lower(),
                    "subject": str(message.get("Subject") or "")[:300],
                    "text": reply_text(message),
                }
            )
    return found


async def sync_email_replies(organization_id: int, *, force: bool = False) -> int:
    """Import new replies to sent emails. Returns how many were added."""
    now = time.monotonic()
    if not force and now - _last_sync.get(organization_id, 0) < SYNC_INTERVAL_SECONDS:
        return 0
    lock = _sync_locks.setdefault(organization_id, asyncio.Lock())
    if lock.locked():
        return 0
    async with lock:
        _last_sync[organization_id] = now
        connection = await db_client.get_channel_connection(
            organization_id, "bulk_email"
        )
        if connection is None:
            return 0
        config = dict(connection.config or {})
        host = imap_host(config)
        if not host:
            return 0
        sent = await db_client.list_sent_email_message_ids(
            organization_id, datetime.now(UTC) - timedelta(days=SYNC_LOOKBACK_DAYS)
        )
        if not sent:
            return 0
        try:
            replies = await asyncio.to_thread(_fetch_replies, config, host, set(sent))
        except (imaplib.IMAP4.error, OSError) as exc:
            logger.warning(f"Email reply sync failed for org {organization_id}: {exc}")
            return 0
        added = 0
        for reply in replies:
            recipient, crm_contact_id, contact_name = sent[reply["original"]]
            stored = await db_client.add_whatsapp_message(
                organization_id,
                channel="bulk_email",
                contact_phone=recipient,
                contact_name=contact_name or reply["from_name"],
                direction="in",
                sender="contact",
                subject=reply["subject"] or None,
                body=reply["text"] or "(no text)",
                provider_message_id=reply["message_id"],
                crm_contact_id=crm_contact_id,
            )
            added += stored is not None
        return added


def inbox_status(channel: str, config: dict | None) -> dict[str, Any]:
    """What the Inbox page says about replies for this channel."""
    if channel == "bulk_sms":
        return {
            "replies": False,
            "note": "Fast2SMS does not deliver incoming SMS, so this inbox shows the messages you send.",
        }
    host = imap_host(config or {})
    return {
        "replies": bool(host),
        "note": (
            f"Replies are read from {host} every minute. Only replies to emails sent from here are shown."
            if host
            else "This email service only sends, so replies go to your mailbox, not here."
        ),
    }
