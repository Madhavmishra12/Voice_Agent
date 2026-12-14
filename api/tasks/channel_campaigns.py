"""ARQ jobs that send multi-channel campaign batches.

``process_channel_campaign`` sends one batch and re-enqueues itself while work
remains inside the contact window. ``sweep_channel_campaigns`` restarts running
campaigns every few minutes (new window opened, new day's limit, lost job).
A per-campaign Redis lock keeps two jobs from sending the same batch twice.
"""

from loguru import logger

from api.db import db_client
from api.services.channel_campaigns.runner import process_campaign
from api.tasks.function_names import FunctionNames

NEXT_BATCH_DELAY_SECONDS = 5
LOCK_SECONDS = 600


def _lock_key(campaign_id: int) -> str:
    return f"channel-campaign-lock:{campaign_id}"


async def process_channel_campaign(ctx, campaign_id: int, organization_id: int) -> dict:
    redis = ctx["redis"]
    if not await redis.set(_lock_key(campaign_id), "1", nx=True, ex=LOCK_SECONDS):
        return {"status": "locked"}
    try:
        result = await process_campaign(campaign_id, organization_id)
    finally:
        await redis.delete(_lock_key(campaign_id))
    logger.info(f"Channel campaign {campaign_id} batch: {result}")
    # More to send right now (window open, limit not reached): keep going.
    if result["status"] == "running" and (result["sent"] or result["failed"]):
        await redis.enqueue_job(
            FunctionNames.PROCESS_CHANNEL_CAMPAIGN,
            campaign_id,
            organization_id,
            _defer_by=NEXT_BATCH_DELAY_SECONDS,
        )
    return result


async def sweep_channel_campaigns(ctx) -> int:
    running = await db_client.list_running_channel_campaign_ids()
    for campaign_id, organization_id in running:
        await ctx["redis"].enqueue_job(
            FunctionNames.PROCESS_CHANNEL_CAMPAIGN, campaign_id, organization_id
        )
    return len(running)
