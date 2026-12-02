from __future__ import annotations

import asyncio
import json
from collections import defaultdict
from typing import Any


class RealtimeHub:
    """Broadcasts organization-scoped events over WebSockets / SSE."""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[str]]] = defaultdict(set)

    def subscribe(self, organization_id: str) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=100)
        self._subscribers[organization_id].add(q)
        return q

    def unsubscribe(self, organization_id: str, queue: asyncio.Queue[str]) -> None:
        subs = self._subscribers.get(organization_id)
        if subs:
            subs.discard(queue)
            if not subs:
                self._subscribers.pop(organization_id, None)

    async def publish(self, organization_id: str, event_type: str, payload: dict[str, Any]) -> None:
        subs = list(self._subscribers.get(organization_id, ()))
        if not subs:
            return
        message = json.dumps({"type": event_type, "payload": payload}, default=str)
        for q in subs:
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(message)
            except asyncio.QueueFull:
                pass


realtime_hub = RealtimeHub()
