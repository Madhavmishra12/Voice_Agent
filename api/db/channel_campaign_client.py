from datetime import UTC, datetime

from sqlalchemy import func
from sqlalchemy.future import select

from api.db.base_client import BaseDBClient
from api.db.models import (
    ChannelCampaignModel,
    ChannelConnectionModel,
    ChannelDeliveryModel,
    CRMContactModel,
)


class ChannelCampaignClient(BaseDBClient):
    # ----- Connections --------------------------------------------------------

    async def list_channel_connections(
        self, organization_id: int
    ) -> list[ChannelConnectionModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelConnectionModel)
                .where(ChannelConnectionModel.organization_id == organization_id)
                .order_by(ChannelConnectionModel.channel)
            )
            return list(result.scalars().all())

    async def get_channel_connection(
        self, organization_id: int, channel: str
    ) -> ChannelConnectionModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelConnectionModel).where(
                    ChannelConnectionModel.organization_id == organization_id,
                    ChannelConnectionModel.channel == channel,
                )
            )
            return result.scalar_one_or_none()

    async def upsert_channel_connection(
        self,
        organization_id: int,
        channel: str,
        *,
        display_name: str,
        config: dict,
        user_id: int | None,
    ) -> ChannelConnectionModel:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelConnectionModel).where(
                    ChannelConnectionModel.organization_id == organization_id,
                    ChannelConnectionModel.channel == channel,
                )
            )
            connection = result.scalar_one_or_none()
            if connection is None:
                connection = ChannelConnectionModel(
                    organization_id=organization_id,
                    channel=channel,
                    created_by=user_id,
                )
                session.add(connection)
            connection.display_name = display_name
            connection.config = config
            await session.commit()
            await session.refresh(connection)
            return connection

    async def delete_channel_connection(
        self, organization_id: int, channel: str
    ) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelConnectionModel).where(
                    ChannelConnectionModel.organization_id == organization_id,
                    ChannelConnectionModel.channel == channel,
                )
            )
            connection = result.scalar_one_or_none()
            if connection is None:
                return False
            await session.delete(connection)
            await session.commit()
            return True

    # ----- Campaigns ----------------------------------------------------------

    async def list_channel_campaigns(
        self, organization_id: int
    ) -> list[ChannelCampaignModel]:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelCampaignModel)
                .where(ChannelCampaignModel.organization_id == organization_id)
                .order_by(ChannelCampaignModel.id.desc())
            )
            return list(result.scalars().all())

    async def get_channel_campaign(
        self, campaign_id: int, organization_id: int
    ) -> ChannelCampaignModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelCampaignModel).where(
                    ChannelCampaignModel.id == campaign_id,
                    ChannelCampaignModel.organization_id == organization_id,
                )
            )
            return result.scalar_one_or_none()

    async def create_channel_campaign(
        self, organization_id: int, created_by: int | None, **fields
    ) -> ChannelCampaignModel:
        async with self.async_session() as session:
            campaign = ChannelCampaignModel(
                organization_id=organization_id, created_by=created_by, **fields
            )
            session.add(campaign)
            await session.commit()
            await session.refresh(campaign)
            return campaign

    async def update_channel_campaign(
        self, campaign_id: int, organization_id: int, **fields
    ) -> ChannelCampaignModel | None:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelCampaignModel).where(
                    ChannelCampaignModel.id == campaign_id,
                    ChannelCampaignModel.organization_id == organization_id,
                )
            )
            campaign = result.scalar_one_or_none()
            if campaign is None:
                return None
            for key, value in fields.items():
                setattr(campaign, key, value)
            await session.commit()
            await session.refresh(campaign)
            return campaign

    async def delete_channel_campaign(
        self, campaign_id: int, organization_id: int
    ) -> bool:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelCampaignModel).where(
                    ChannelCampaignModel.id == campaign_id,
                    ChannelCampaignModel.organization_id == organization_id,
                )
            )
            campaign = result.scalar_one_or_none()
            if campaign is None:
                return False
            await session.delete(campaign)
            await session.commit()
            return True

    async def list_running_channel_campaign_ids(self) -> list[tuple[int, int]]:
        """(campaign_id, organization_id) for every running campaign, for the sweep."""
        async with self.async_session() as session:
            result = await session.execute(
                select(
                    ChannelCampaignModel.id, ChannelCampaignModel.organization_id
                ).where(ChannelCampaignModel.status == "running")
            )
            return [(row[0], row[1]) for row in result.all()]

    # ----- Audience -----------------------------------------------------------

    async def list_campaign_audience(
        self, organization_id: int, stage: str | None
    ) -> list[CRMContactModel]:
        filters = [CRMContactModel.organization_id == organization_id]
        if stage:
            filters.append(CRMContactModel.stage == stage)
        async with self.async_session() as session:
            result = await session.execute(
                select(CRMContactModel).where(*filters).order_by(CRMContactModel.id)
            )
            return list(result.scalars().all())

    # ----- Deliveries ---------------------------------------------------------

    async def count_channel_deliveries(self, campaign_id: int) -> int:
        async with self.async_session() as session:
            total = await session.scalar(
                select(func.count(ChannelDeliveryModel.id)).where(
                    ChannelDeliveryModel.campaign_id == campaign_id
                )
            )
            return int(total or 0)

    async def create_channel_deliveries(
        self, organization_id: int, campaign_id: int, rows: list[dict]
    ) -> int:
        async with self.async_session() as session:
            session.add_all(
                ChannelDeliveryModel(
                    organization_id=organization_id, campaign_id=campaign_id, **row
                )
                for row in rows
            )
            await session.commit()
            return len(rows)

    async def get_channel_delivery_stats(
        self, campaign_id: int
    ) -> dict[str, dict[str, int]]:
        """{channel: {status: count}} for one campaign."""
        async with self.async_session() as session:
            result = await session.execute(
                select(
                    ChannelDeliveryModel.channel,
                    ChannelDeliveryModel.status,
                    func.count(ChannelDeliveryModel.id),
                )
                .where(ChannelDeliveryModel.campaign_id == campaign_id)
                .group_by(ChannelDeliveryModel.channel, ChannelDeliveryModel.status)
            )
            stats: dict[str, dict[str, int]] = {}
            for channel, status, count in result.all():
                stats.setdefault(channel, {})[status] = int(count)
            return stats

    async def list_channel_deliveries(
        self, campaign_id: int, organization_id: int, limit: int = 200
    ) -> list[tuple[ChannelDeliveryModel, str | None]]:
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelDeliveryModel, CRMContactModel.name)
                .outerjoin(
                    CRMContactModel,
                    CRMContactModel.id == ChannelDeliveryModel.contact_id,
                )
                .where(
                    ChannelDeliveryModel.campaign_id == campaign_id,
                    ChannelDeliveryModel.organization_id == organization_id,
                )
                .order_by(ChannelDeliveryModel.id.desc())
                .limit(limit)
            )
            return [(delivery, name) for delivery, name in result.all()]

    async def list_pending_channel_deliveries(
        self, campaign_id: int, limit: int
    ) -> list[tuple[ChannelDeliveryModel, CRMContactModel | None]]:
        """Pending sends, social posts first, with their lead for personalization."""
        async with self.async_session() as session:
            result = await session.execute(
                select(ChannelDeliveryModel, CRMContactModel)
                .outerjoin(
                    CRMContactModel,
                    CRMContactModel.id == ChannelDeliveryModel.contact_id,
                )
                .where(
                    ChannelDeliveryModel.campaign_id == campaign_id,
                    ChannelDeliveryModel.status == "pending",
                )
                .order_by(
                    ChannelDeliveryModel.contact_id.asc().nulls_first(),
                    ChannelDeliveryModel.id,
                )
                .limit(limit)
            )
            return [(delivery, contact) for delivery, contact in result.all()]

    async def count_channel_deliveries_sent_since(
        self, campaign_id: int, since: datetime
    ) -> int:
        async with self.async_session() as session:
            total = await session.scalar(
                select(func.count(ChannelDeliveryModel.id)).where(
                    ChannelDeliveryModel.campaign_id == campaign_id,
                    ChannelDeliveryModel.contact_id.is_not(None),
                    ChannelDeliveryModel.status.in_(["sent", "failed"]),
                    ChannelDeliveryModel.sent_at >= since,
                )
            )
            return int(total or 0)

    async def mark_channel_delivery(
        self,
        delivery_id: int,
        *,
        status: str,
        provider_message_id: str | None = None,
        error: str | None = None,
    ) -> None:
        async with self.async_session() as session:
            delivery = await session.get(ChannelDeliveryModel, delivery_id)
            if delivery is None:
                return
            delivery.status = status
            delivery.provider_message_id = provider_message_id
            delivery.error = error
            delivery.sent_at = datetime.now(UTC)
            await session.commit()
