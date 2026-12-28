"""Database client for WhatsApp conversations."""

from datetime import UTC, datetime
from typing import Optional

from sqlalchemy import func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import CRMContactModel, WhatsAppMessageModel


class WhatsAppMessageClient(BaseDBClient):
    async def add_whatsapp_message(
        self,
        organization_id: int,
        *,
        contact_phone: str,
        direction: str,
        sender: str,
        body: str,
        contact_name: Optional[str] = None,
        chat_jid: Optional[str] = None,
        provider_message_id: Optional[str] = None,
        crm_contact_id: Optional[int] = None,
        channel: str = "whatsapp",
        subject: Optional[str] = None,
    ) -> Optional[WhatsAppMessageModel]:
        """Store a message; returns None when this provider id was already stored."""
        values = dict(
            organization_id=organization_id,
            channel=channel,
            subject=subject,
            contact_phone=contact_phone,
            contact_name=contact_name,
            chat_jid=chat_jid,
            direction=direction,
            sender=sender,
            body=body,
            provider_message_id=provider_message_id or None,
            crm_contact_id=crm_contact_id,
            created_at=datetime.now(UTC),
        )
        statement = (
            insert(WhatsAppMessageModel)
            .values(**values)
            .on_conflict_do_nothing(
                index_elements=["organization_id", "provider_message_id"],
                index_where=WhatsAppMessageModel.provider_message_id.isnot(None),
            )
            .returning(WhatsAppMessageModel)
        )
        async with self.async_session() as session:
            result = await session.execute(statement)
            row = result.scalar_one_or_none()
            await session.commit()
            return row

    async def list_whatsapp_messages(
        self,
        organization_id: int,
        contact_phone: str,
        limit: int = 200,
        channel: str = "whatsapp",
    ) -> list[WhatsAppMessageModel]:
        """The latest ``limit`` messages of one chat, oldest first."""
        async with self.async_session() as session:
            result = await session.execute(
                select(WhatsAppMessageModel)
                .where(
                    WhatsAppMessageModel.organization_id == organization_id,
                    WhatsAppMessageModel.channel == channel,
                    WhatsAppMessageModel.contact_phone == contact_phone,
                )
                .order_by(
                    WhatsAppMessageModel.created_at.desc(),
                    WhatsAppMessageModel.id.desc(),
                )
                .limit(limit)
            )
            return list(reversed(result.scalars().all()))

    async def list_whatsapp_conversations(
        self, organization_id: int, limit: int = 200, channel: str = "whatsapp"
    ) -> list[dict]:
        """One row per chat with its latest message, newest chat first."""
        msg = WhatsAppMessageModel
        latest = (
            select(
                msg.contact_phone,
                func.max(msg.id).label("last_id"),
                func.count(msg.id).label("messages"),
                func.max(msg.contact_name).label("name"),
            )
            .where(msg.organization_id == organization_id, msg.channel == channel)
            .group_by(msg.contact_phone)
            .subquery()
        )
        query = (
            select(msg, latest.c.messages, latest.c.name)
            .join(latest, msg.id == latest.c.last_id)
            .order_by(msg.created_at.desc())
            .limit(limit)
        )
        async with self.async_session() as session:
            rows = (await session.execute(query)).all()
        return [
            {
                "contact_phone": row[0].contact_phone,
                "contact_name": row.name,
                "last_message": row[0].body,
                "last_subject": row[0].subject,
                "last_direction": row[0].direction,
                "last_sender": row[0].sender,
                "last_at": row[0].created_at,
                "messages": row.messages,
            }
            for row in rows
        ]

    async def last_whatsapp_chat_jid(
        self, organization_id: int, contact_phone: str
    ) -> Optional[str]:
        async with self.async_session() as session:
            result = await session.execute(
                select(WhatsAppMessageModel.chat_jid)
                .where(
                    WhatsAppMessageModel.organization_id == organization_id,
                    WhatsAppMessageModel.channel == "whatsapp",
                    WhatsAppMessageModel.contact_phone == contact_phone,
                    WhatsAppMessageModel.chat_jid.isnot(None),
                )
                .order_by(WhatsAppMessageModel.id.desc())
                .limit(1)
            )
            return result.scalar_one_or_none()

    async def has_outbound_whatsapp_message(
        self, organization_id: int, contact_phone: str
    ) -> bool:
        """Whether this number was ever messaged from the app."""
        async with self.async_session() as session:
            result = await session.execute(
                select(WhatsAppMessageModel.id)
                .where(
                    WhatsAppMessageModel.organization_id == organization_id,
                    WhatsAppMessageModel.channel == "whatsapp",
                    WhatsAppMessageModel.contact_phone == contact_phone,
                    WhatsAppMessageModel.direction == "out",
                )
                .limit(1)
            )
            return result.scalar_one_or_none() is not None

    async def list_sent_email_message_ids(
        self, organization_id: int, since: datetime
    ) -> dict[str, tuple[str, Optional[int], Optional[str]]]:
        """Message-IDs of emails sent since ``since``, mapped to
        (recipient, CRM contact id, contact name). Replies are matched on these."""
        msg = WhatsAppMessageModel
        async with self.async_session() as session:
            rows = (
                await session.execute(
                    select(
                        msg.provider_message_id,
                        msg.contact_phone,
                        msg.crm_contact_id,
                        msg.contact_name,
                    ).where(
                        msg.organization_id == organization_id,
                        msg.channel == "bulk_email",
                        msg.direction == "out",
                        msg.provider_message_id.isnot(None),
                        msg.created_at >= since,
                    )
                )
            ).all()
        return {row[0]: (row[1], row[2], row[3]) for row in rows}

    async def find_crm_contact_by_email(
        self, organization_id: int, email: str
    ) -> Optional[CRMContactModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel)
                .where(
                    CRMContactModel.organization_id == organization_id,
                    func.lower(CRMContactModel.email) == email.strip().lower(),
                )
                .order_by(CRMContactModel.id)
                .limit(1)
            )
            return result.scalar_one_or_none()

    async def find_crm_contact_by_phone(
        self, organization_id: int, phone_digits: str
    ) -> Optional[CRMContactModel]:
        """Match on the last 10 digits, so +91 / 0 prefixes do not matter."""
        tail = phone_digits[-10:]
        if len(tail) < 8:
            return None
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel)
                .where(
                    CRMContactModel.organization_id == organization_id,
                    func.right(
                        func.regexp_replace(CRMContactModel.phone, r"\D", "", "g"), 10
                    )
                    == tail,
                )
                .order_by(CRMContactModel.id)
                .limit(1)
            )
            return result.scalar_one_or_none()
