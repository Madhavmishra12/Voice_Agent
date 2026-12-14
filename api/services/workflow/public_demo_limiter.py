"""Abuse and runtime budgets for the public Fcoused demo call."""

import hashlib
import hmac
import os
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import redis.asyncio as aioredis
from loguru import logger

from api.constants import DATABASE_URL, REDIS_URL

DEMO_TIMEZONE = ZoneInfo("Asia/Kolkata")
DEMO_ENABLED = os.getenv("FCUSED_DEMO_ENABLED", "true").strip().lower() == "true"
DEMO_MAX_CALLS_PER_IP_PER_DAY = int(
    os.getenv("FCUSED_DEMO_MAX_CALLS_PER_IP_PER_DAY", "10")
)
# The daily hard budget is reserved in maximum call-seconds, not estimated
# dollars: provider prices vary, but the server can guarantee that no more than
# this many seconds of demo sessions are issued each day.
DEMO_DAILY_MAX_RUNTIME_SECONDS = int(
    os.getenv("FCUSED_DEMO_DAILY_MAX_RUNTIME_SECONDS", "1200")
)
DEMO_CALL_DURATION_SECONDS = 60
DEMO_ENABLED_REDIS_KEY = "fcoused_demo:enabled"

_redis: aioredis.Redis | None = None


class DemoBudgetExceeded(Exception):
    """The per-visitor or global daily demo budget has been exhausted."""

    def __init__(self, scope: str):
        super().__init__(scope)
        self.scope = scope


async def _get_redis() -> aioredis.Redis:
    global _redis
    if _redis is None:
        _redis = aioredis.from_url(REDIS_URL, decode_responses=True)
    return _redis


async def is_public_demo_enabled() -> bool:
    """Read the live Redis kill switch; deny service if Redis is unavailable."""
    if not DEMO_ENABLED:
        return False
    try:
        override = await (await _get_redis()).get(DEMO_ENABLED_REDIS_KEY)
    except Exception as exc:  # noqa: BLE001 - Redis failure must fail closed.
        logger.error(f"Public demo enable switch could not be read: {exc}")
        return False
    return override not in {"0", "false", "off", "disabled"}


def _daily_window(now: datetime | None = None) -> tuple[str, int]:
    local_now = (now or datetime.now(UTC)).astimezone(DEMO_TIMEZONE)
    next_midnight = datetime.combine(
        local_now.date() + timedelta(days=1), time.min, tzinfo=DEMO_TIMEZONE
    )
    ttl = max(1, int((next_midnight - local_now).total_seconds()) + 60)
    return local_now.date().isoformat(), ttl


def _visitor_key(ip_address: str, date_key: str) -> str:
    # Do not persist a visitor's raw IP in Redis. DATABASE_URL is a stable,
    # server-only secret already shared by API workers.
    digest = hmac.new(
        DATABASE_URL.encode("utf-8"),
        ip_address.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    return f"fcoused_demo:visitor:{date_key}:{digest}"


async def reserve_demo_call(ip_address: str) -> None:
    """Atomically reserve one one-minute call against both daily limits."""
    if DEMO_MAX_CALLS_PER_IP_PER_DAY < 1 or DEMO_DAILY_MAX_RUNTIME_SECONDS < 1:
        raise DemoBudgetExceeded("daily")

    date_key, ttl = _daily_window()
    global_key = f"fcoused_demo:runtime:{date_key}"
    visitor_key = _visitor_key(ip_address, date_key)
    script = """
    local runtime = tonumber(redis.call('GET', KEYS[1]) or '0')
    local visitor_calls = tonumber(redis.call('GET', KEYS[2]) or '0')
    local duration = tonumber(ARGV[1])
    if runtime + duration > tonumber(ARGV[2]) then return -1 end
    if visitor_calls >= tonumber(ARGV[3]) then return -2 end
    redis.call('INCRBY', KEYS[1], duration)
    redis.call('EXPIRE', KEYS[1], tonumber(ARGV[4]))
    redis.call('INCR', KEYS[2])
    redis.call('EXPIRE', KEYS[2], tonumber(ARGV[4]))
    return 1
    """

    try:
        result = await (await _get_redis()).eval(
            script,
            2,
            global_key,
            visitor_key,
            DEMO_CALL_DURATION_SECONDS,
            DEMO_DAILY_MAX_RUNTIME_SECONDS,
            DEMO_MAX_CALLS_PER_IP_PER_DAY,
            ttl,
        )
    except Exception as exc:
        logger.error(f"Public demo budget could not be reserved: {exc}")
        raise DemoBudgetExceeded("unavailable") from exc

    if result == -1:
        raise DemoBudgetExceeded("daily")
    if result == -2:
        raise DemoBudgetExceeded("visitor")
    if result != 1:
        raise DemoBudgetExceeded("unavailable")
