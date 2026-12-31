"""The worker sync listener must survive Redis dropping its connection."""

import asyncio

import pytest
from redis.exceptions import ConnectionError as RedisConnectionError

from api.services.worker_sync import manager as manager_module
from api.services.worker_sync.manager import WorkerSyncManager
from api.services.worker_sync.protocol import WorkerSyncEvent


class FakePubSub:
    """Yields its messages, then either drops the connection or stays idle."""

    def __init__(self, messages=(), drops=False, subscribe_fails=False):
        self.messages = messages
        self.drops = drops
        self.subscribe_fails = subscribe_fails
        self.closed = False

    async def subscribe(self, channel):
        if self.subscribe_fails:
            raise RedisConnectionError("Connect call failed")

    async def listen(self):
        for message in self.messages:
            yield message
        if self.drops:
            raise RedisConnectionError("Connection closed by server.")
        await asyncio.Event().wait()

    async def aclose(self):
        self.closed = True


class FakeRedis:
    def __init__(self, pubsubs):
        self.remaining = list(pubsubs)

    def pubsub(self):
        return self.remaining.pop(0)

    async def aclose(self):
        pass


def _message(org_id):
    event = WorkerSyncEvent(event_type="recordings", action="update", org_id=org_id)
    return {"type": "message", "data": event.to_json()}


@pytest.fixture
def start_manager(monkeypatch):
    monkeypatch.setattr(manager_module, "RECONNECT_INITIAL_DELAY", 0.001)
    monkeypatch.setattr(manager_module, "RECONNECT_MAX_DELAY", 0.002)

    async def _start(pubsubs, handler):
        async def from_url(*args, **kwargs):
            return FakeRedis(pubsubs)

        monkeypatch.setattr(manager_module.aioredis, "from_url", from_url)
        manager = WorkerSyncManager("redis://unused")
        manager.register("recordings", handler)
        await manager.start()
        return manager

    return _start


async def test_listener_resubscribes_after_connection_drops(start_manager):
    received = []
    done = asyncio.Event()

    async def handler(event):
        received.append(event.org_id)
        if event.org_id == "after":
            done.set()

    pubsubs = [
        FakePubSub([_message("before")], drops=True),
        FakePubSub(subscribe_fails=True),
        FakePubSub(subscribe_fails=True),
        FakePubSub([_message("after")]),
    ]
    manager = await start_manager(pubsubs, handler)
    await asyncio.wait_for(done.wait(), timeout=2)
    await manager.stop()

    assert received == ["before", "after"]
    assert all(pubsub.closed for pubsub in pubsubs)


async def test_stop_while_redis_is_down(start_manager):
    async def handler(event):
        pass

    pubsubs = [FakePubSub(drops=True)] + [
        FakePubSub(subscribe_fails=True) for _ in range(1000)
    ]
    manager = await start_manager(pubsubs, handler)
    await asyncio.sleep(0.02)
    assert not manager._listener_task.done()

    await asyncio.wait_for(manager.stop(), timeout=2)
    assert manager._listener_task.done()
