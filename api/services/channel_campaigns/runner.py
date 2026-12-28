"""Launching and running multi-channel campaigns.

Launch validates connections, then writes one ``channel_deliveries`` row per
lead per direct channel (email/SMS/WhatsApp) and one per social channel. The
ARQ task :func:`process_campaign` sends pending rows inside the campaign's
contact window and daily limit; a cron sweep picks running campaigns up again,
so the DB rows are the source of truth and sends survive worker restarts.
"""

import csv
import io
from datetime import UTC, datetime, time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from loguru import logger

from api.db import db_client
from api.services.channel_campaigns import inbox, providers
from api.services.channel_campaigns.channels import (
    CHANNEL_SPECS,
    DIRECT_CHANNELS,
    LINKEDIN_POST_LIMIT,
    SMS_LIMIT,
    SOCIAL_CHANNELS,
    VOICE_CHANNEL,
    missing_fields,
    render_message,
)

BATCH_SIZE = 25


class CampaignError(Exception):
    """A campaign cannot be launched or run as configured; message is user-facing."""


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name or "UTC")
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def _parse_time(value: str, fallback: time) -> time:
    try:
        hours, minutes = (int(part) for part in (value or "").split(":", 1))
        return time(hours, minutes)
    except ValueError:
        return fallback


def within_window(campaign, now: datetime | None = None) -> bool:
    """Whether ``now`` is inside the campaign's start date and daily contact hours."""
    local = (now or datetime.now(UTC)).astimezone(_zone(campaign.timezone))
    if campaign.start_date and local.date().isoformat() < campaign.start_date:
        return False
    start = _parse_time(campaign.window_start, time(10, 0))
    end = _parse_time(campaign.window_end, time(19, 0))
    current = local.time()
    if start <= end:
        return start <= current < end
    return current >= start or current < end  # window crosses midnight


def _local_midnight_utc(campaign, now: datetime | None = None) -> datetime:
    local = (now or datetime.now(UTC)).astimezone(_zone(campaign.timezone))
    return local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)


def validate_for_launch(campaign, connections: dict[str, dict]) -> list[str]:
    """Every reason the campaign cannot launch yet; empty when it can."""
    problems: list[str] = []
    sendable = [c for c in campaign.channels if c != VOICE_CHANNEL]
    if not sendable:
        problems.append(
            "This campaign only uses voice calls. Use “Start voice calls” instead."
        )
    if sendable and not campaign.message.strip():
        problems.append("Write a campaign message.")
    for channel in sendable:
        spec = CHANNEL_SPECS.get(channel)
        if spec is None:
            problems.append(f"Unknown channel: {channel}.")
            continue
        config = connections.get(channel)
        if config is None:
            problems.append(f"Connect {spec.title} first.")
            continue
        missing = missing_fields(channel, config)
        if missing:
            problems.append(
                f"{spec.title} connection is missing: {', '.join(missing)}."
            )
    if (
        "linkedin" in sendable
        and len(render_message(campaign.message)) > LINKEDIN_POST_LIMIT
    ):
        problems.append(
            f"LinkedIn posts are limited to {LINKEDIN_POST_LIMIT} characters."
        )
    if "bulk_sms" in sendable and len(campaign.message) > SMS_LIMIT:
        problems.append(f"SMS messages are limited to {SMS_LIMIT} characters.")
    if "instagram" in sendable and not (campaign.image_url or "").strip():
        problems.append("Instagram posts need an image URL.")
    if "bulk_email" in sendable and not campaign.email_subject.strip():
        problems.append("Add an email subject.")
    return problems


def build_delivery_rows(campaign, contacts) -> list[dict]:
    rows: list[dict] = []
    for channel in campaign.channels:
        if channel in SOCIAL_CHANNELS:
            rows.append({"channel": channel, "contact_id": None, "recipient": None})
        elif channel in DIRECT_CHANNELS:
            for contact in contacts:
                recipient = contact.email if channel == "bulk_email" else contact.phone
                rows.append(
                    {
                        "channel": channel,
                        "contact_id": contact.id,
                        "recipient": recipient,
                        "status": "pending" if recipient else "skipped",
                        "error": None
                        if recipient
                        else (
                            "No email address"
                            if channel == "bulk_email"
                            else "No phone number"
                        ),
                    }
                )
    return rows


async def _connections(organization_id: int) -> dict[str, dict]:
    return {
        connection.channel: dict(connection.config or {})
        for connection in await db_client.list_channel_connections(organization_id)
    }


async def launch_campaign(campaign) -> int:
    """Validate, create deliveries once, and mark the campaign running."""
    if campaign.status not in ("draft", "paused", "failed"):
        raise CampaignError("Only draft, paused or failed campaigns can be launched.")
    problems = validate_for_launch(
        campaign, await _connections(campaign.organization_id)
    )
    if problems:
        raise CampaignError(" ".join(problems))

    created = 0
    if await db_client.count_channel_deliveries(campaign.id) == 0:
        contacts = await db_client.list_campaign_audience(
            campaign.organization_id,
            campaign.audience_stage if campaign.audience == "crm_stage" else None,
        )
        needs_leads = any(c in DIRECT_CHANNELS for c in campaign.channels)
        if needs_leads and not contacts:
            raise CampaignError(
                "No leads match this campaign's audience. Add leads in the CRM first."
            )
        rows = build_delivery_rows(campaign, contacts)
        created = await db_client.create_channel_deliveries(
            campaign.organization_id, campaign.id, rows
        )

    await db_client.update_channel_campaign(
        campaign.id,
        campaign.organization_id,
        status="running",
        last_error=None,
        launched_at=campaign.launched_at or datetime.now(UTC),
        completed_at=None,
    )
    return created


async def _record(campaign, channel, delivery, contact, text, subject, message_id):
    """Show the sent message in the channel's Inbox; never fails the send."""
    try:
        await inbox.record_outbound(
            campaign.organization_id,
            channel,
            delivery.recipient,
            text,
            sender="campaign",
            subject=subject,
            provider_message_id=message_id,
            contact=contact,
        )
    except Exception as exc:
        logger.warning(f"Could not record {channel} message in the inbox: {exc}")


async def _send_one(campaign, delivery, contact, config: dict) -> str:
    channel = delivery.channel
    if channel in SOCIAL_CHANNELS:
        text = render_message(campaign.message)
        if channel == "facebook":
            return await providers.post_facebook(config, text, campaign.image_url)
        if channel == "instagram":
            return await providers.post_instagram(config, text, campaign.image_url)
        return await providers.post_linkedin(config, text)

    text = render_message(campaign.message, contact)
    if channel == "bulk_email":
        subject = render_message(campaign.email_subject, contact) or campaign.name
        message_id = await providers.send_email(
            config, delivery.recipient, subject, text
        )
        await _record(
            campaign, "bulk_email", delivery, contact, text, subject, message_id
        )
        return message_id
    if channel == "bulk_sms":
        message_id = await providers.send_sms(config, delivery.recipient, text)
        await _record(campaign, "bulk_sms", delivery, contact, text, None, message_id)
        return message_id
    if channel == "whatsapp":
        return await providers.send_whatsapp(
            config, delivery.recipient, text, getattr(contact, "name", "") or ""
        )
    raise providers.SendError(f"Unsupported channel {channel}.")


async def process_campaign(
    campaign_id: int, organization_id: int, now: datetime | None = None
) -> dict:
    """Send one batch. Returns {"sent", "failed", "remaining", "status"}."""
    campaign = await db_client.get_channel_campaign(campaign_id, organization_id)
    if campaign is None or campaign.status != "running":
        return {
            "sent": 0,
            "failed": 0,
            "remaining": 0,
            "status": getattr(campaign, "status", None),
        }
    if not within_window(campaign, now):
        return {"sent": 0, "failed": 0, "remaining": -1, "status": "waiting"}

    sent_today = await db_client.count_channel_deliveries_sent_since(
        campaign.id, _local_midnight_utc(campaign, now)
    )
    lead_budget = max(0, campaign.daily_limit - sent_today)
    connections = await _connections(organization_id)
    pending = await db_client.list_pending_channel_deliveries(campaign.id, BATCH_SIZE)

    sent = failed = 0
    for delivery, contact in pending:
        is_lead_send = delivery.contact_id is not None
        if is_lead_send and lead_budget <= 0:
            break
        config = connections.get(delivery.channel)
        try:
            if config is None:
                raise providers.SendError(
                    f"{CHANNEL_SPECS[delivery.channel].title} is no longer connected."
                )
            message_id = await _send_one(campaign, delivery, contact, config)
        except providers.SendError as exc:
            if not exc.permanent:
                # Provider hiccup: leave it pending for the next run.
                await db_client.update_channel_campaign(
                    campaign.id, organization_id, last_error=str(exc)
                )
                logger.warning(f"Channel campaign {campaign.id}: transient error {exc}")
                break
            await db_client.mark_channel_delivery(
                delivery.id, status="failed", error=str(exc)
            )
            failed += 1
        except Exception as exc:  # noqa: BLE001 - never let one send kill the batch
            logger.exception(f"Channel campaign {campaign.id}: send failed")
            await db_client.mark_channel_delivery(
                delivery.id, status="failed", error=f"Unexpected error: {exc}"
            )
            failed += 1
        else:
            await db_client.mark_channel_delivery(
                delivery.id, status="sent", provider_message_id=message_id
            )
            sent += 1
        if is_lead_send:
            lead_budget -= 1

    remaining = len(await db_client.list_pending_channel_deliveries(campaign.id, 1))
    status = "running"
    if remaining == 0:
        status = "completed"
        await db_client.update_channel_campaign(
            campaign.id,
            organization_id,
            status="completed",
            completed_at=datetime.now(UTC),
        )
    return {"sent": sent, "failed": failed, "remaining": remaining, "status": status}


async def export_voice_audience(campaign) -> dict:
    """Write the campaign's CRM leads with phone numbers to a CSV for a voice campaign."""
    from api.services.storage import storage_fs

    if campaign.contact_file and isinstance(campaign.contact_file, dict):
        file_key = str(campaign.contact_file.get("file_key") or "")
        if file_key.startswith(f"campaigns/{campaign.organization_id}/"):
            return campaign.contact_file

    contacts = await db_client.list_campaign_audience(
        campaign.organization_id,
        campaign.audience_stage if campaign.audience == "crm_stage" else None,
    )
    callable_contacts = [c for c in contacts if providers.e164(c.phone or "")]
    if not callable_contacts:
        raise CampaignError("No leads in this audience have a phone number to call.")

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["phone_number", "name", "email", "company"])
    for contact in callable_contacts:
        writer.writerow(
            [
                providers.e164(contact.phone),
                contact.name,
                contact.email or "",
                contact.company or "",
            ]
        )
    stamp = datetime.now(UTC).strftime("%Y%m%d%H%M%S")
    file_name = f"channel-campaign-{campaign.id}-{stamp}.csv"
    file_key = f"campaigns/{campaign.organization_id}/{file_name}"
    if not await storage_fs.acreate_file_from_bytes(
        file_key, buffer.getvalue().encode("utf-8")
    ):
        raise CampaignError(
            "Could not save the call list. Check that file storage is running."
        )
    return {"file_key": file_key, "file_name": file_name, "source_type": "csv"}
