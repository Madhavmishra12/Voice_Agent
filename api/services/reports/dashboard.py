"""Organization-wide home dashboard: call metrics across every voice agent."""

import math
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from api.db import db_client

# Dispositions that mean the callee never picked up.
_MISSED = {
    "no-answer",
    "no_answer",
    "noanswer",
    "busy",
    "missed",
    "rejected",
    "canceled",
    "cancelled",
    "voicemail",
    "not_reachable",
}


def _duration(value: Any) -> float | None:
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(seconds) or seconds < 0:
        return None
    return seconds


def classify_call(
    disposition: str | None, is_completed: bool, seconds: float | None
) -> str:
    """Return connected, missed, failed or not_connected for one call."""
    label = (disposition or "").strip().lower()
    if label in _MISSED:
        return "missed"
    if "error" in label or "fail" in label:
        return "failed"
    if is_completed and (seconds or 0) > 0:
        return "connected"
    if label and is_completed:
        return "connected"
    return "not_connected"


def _key(value: Any) -> Any:
    return value[0] if isinstance(value, list) and value else value


class DashboardService:
    async def get_overview(
        self, *, organization_id: int, days: int, timezone: str
    ) -> dict[str, Any]:
        zone = ZoneInfo(timezone)
        utc = ZoneInfo("UTC")
        today = datetime.now(zone).date()
        start_day = today - timedelta(days=days - 1)
        start_utc = datetime.combine(start_day, time.min, tzinfo=zone).astimezone(utc)
        end_utc = datetime.combine(
            today + timedelta(days=1), time.min, tzinfo=zone
        ).astimezone(utc)
        previous_start_utc = datetime.combine(
            start_day - timedelta(days=days), time.min, tzinfo=zone
        ).astimezone(utc)

        runs = await db_client.get_dashboard_runs(
            organization_id=organization_id, start_utc=start_utc, end_utc=end_utc
        )
        previous_runs = await db_client.get_dashboard_runs(
            organization_id=organization_id,
            start_utc=previous_start_utc,
            end_utc=start_utc,
        )

        metrics = self._metrics(runs)
        previous = self._metrics(previous_runs)
        orders = await db_client.list_order_totals(
            organization_id, created_from=start_utc, created_to=end_utc
        )
        previous_orders = await db_client.list_order_totals(
            organization_id, created_from=previous_start_utc, created_to=start_utc
        )
        leads = await db_client.list_crm_contact_created_times(
            organization_id, created_from=start_utc, created_to=end_utc
        )
        previous_leads = await db_client.list_crm_contact_created_times(
            organization_id, created_from=previous_start_utc, created_to=start_utc
        )
        daily = self._daily(runs, zone, start_day, today)
        self._add_business_daily(daily, orders, leads, zone)
        return {
            "days": days,
            "timezone": timezone,
            "start_date": start_day.isoformat(),
            "end_date": today.isoformat(),
            "metrics": metrics,
            "previous_metrics": previous,
            "daily": daily,
            "business": self._business(orders, leads),
            "previous_business": self._business(previous_orders, previous_leads),
            "agents": await self._agents(organization_id, runs),
            "outcomes": self._outcomes(runs),
            "recent_calls": self._recent(runs[:8]),
            "setup": await self._setup(organization_id),
        }

    def _metrics(self, runs: list[dict[str, Any]]) -> dict[str, Any]:
        outcomes: Counter[str] = Counter()
        talk_time = 0.0
        inbound = outbound = web = 0
        for run in runs:
            seconds = _duration(run["duration_seconds"])
            outcome = classify_call(run["disposition"], run["is_completed"], seconds)
            outcomes[outcome] += 1
            if outcome == "connected" and seconds:
                talk_time += seconds
            if run["mode"] in ("smallwebrtc", "webrtc"):
                web += 1
            elif (run["call_type"] or "").lower() == "inbound":
                inbound += 1
            else:
                outbound += 1
        total = len(runs)
        connected = outcomes["connected"]
        return {
            "total_calls": total,
            "connected_calls": connected,
            "missed_calls": outcomes["missed"],
            "failed_calls": outcomes["failed"],
            "not_connected_calls": outcomes["not_connected"],
            "connect_rate": round(connected / total * 100, 1) if total else None,
            "total_talk_time_seconds": round(talk_time, 1),
            "average_duration_seconds": round(talk_time / connected, 1)
            if connected
            else None,
            "inbound_calls": inbound,
            "outbound_calls": outbound,
            "web_calls": web,
        }

    @staticmethod
    def _counted(orders: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [o for o in orders if (o.get("status") or "") != "cancelled"]

    def _business(
        self, orders: list[dict[str, Any]], leads: list[datetime]
    ) -> dict[str, Any]:
        """Orders, sales and new leads in a window. Cancelled orders don't count."""
        counted = self._counted(orders)
        priced = [o for o in counted if (o.get("total") or 0) > 0]
        revenue = round(sum(o["total"] for o in priced), 2)
        return {
            "orders": len(counted),
            "revenue": revenue,
            "average_order_value": round(revenue / len(priced), 2) if priced else None,
            "currency": counted[0]["currency"] if counted else "INR",
            "new_leads": len(leads),
        }

    def _add_business_daily(
        self,
        daily: list[dict[str, Any]],
        orders: list[dict[str, Any]],
        leads: list[datetime],
        zone: ZoneInfo,
    ) -> None:
        by_day = {row["date"]: row for row in daily}
        for row in daily:
            row.update({"orders": 0, "revenue": 0.0, "leads": 0})
        for order in self._counted(orders):
            row = by_day.get(order["created_at"].astimezone(zone).date().isoformat())
            if row is not None:
                row["orders"] += 1
                row["revenue"] = round(row["revenue"] + (order.get("total") or 0), 2)
        for created in leads:
            row = by_day.get(created.astimezone(zone).date().isoformat())
            if row is not None:
                row["leads"] += 1

    def _daily(
        self, runs: list[dict[str, Any]], zone: ZoneInfo, start: date, end: date
    ) -> list[dict[str, Any]]:
        buckets: dict[str, Counter[str]] = defaultdict(Counter)
        for run in runs:
            day = run["created_at"].astimezone(zone).date().isoformat()
            seconds = _duration(run["duration_seconds"])
            buckets[day]["calls"] += 1
            outcome = classify_call(run["disposition"], run["is_completed"], seconds)
            buckets[day][outcome] += 1
        series = []
        day = start
        while day <= end:
            counts = buckets.get(day.isoformat(), Counter())
            series.append(
                {
                    "date": day.isoformat(),
                    "calls": counts["calls"],
                    "connected": counts["connected"],
                    "failed": counts["failed"] + counts["missed"],
                }
            )
            day += timedelta(days=1)
        return series

    async def _agents(
        self, organization_id: int, runs: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        stats: dict[int, dict[str, Any]] = {}
        for workflow in await db_client.get_workflows_for_organization(organization_id):
            status = getattr(workflow.status, "value", workflow.status)
            if status != "active":
                continue
            stats[workflow.id] = {
                "workflow_id": workflow.id,
                "name": workflow.name,
                "calls": 0,
                "connected": 0,
                "failed": 0,
                "talk_time_seconds": 0.0,
                "last_call_at": None,
            }
        for run in runs:
            row = stats.get(run["workflow_id"])
            if row is None:
                continue
            seconds = _duration(run["duration_seconds"])
            outcome = classify_call(run["disposition"], run["is_completed"], seconds)
            row["calls"] += 1
            if outcome == "connected":
                row["connected"] += 1
                row["talk_time_seconds"] += seconds or 0
            elif outcome in ("failed", "missed"):
                row["failed"] += 1
            if row["last_call_at"] is None:
                row["last_call_at"] = run["created_at"].isoformat()
        rows = list(stats.values())
        for row in rows:
            row["talk_time_seconds"] = round(row["talk_time_seconds"], 1)
            row["connect_rate"] = (
                round(row["connected"] / row["calls"] * 100, 1)
                if row["calls"]
                else None
            )
        rows.sort(key=lambda r: (-r["calls"], r["name"].casefold()))
        return rows

    def _outcomes(self, runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        counts = Counter(
            (run["disposition"] or "").strip() or "no result recorded" for run in runs
        )
        top = counts.most_common(6)
        other = sum(counts.values()) - sum(count for _, count in top)
        if other:
            top.append(("other", other))
        return [{"label": label, "count": count} for label, count in top]

    def _recent(self, runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        recent = []
        for run in runs:
            seconds = _duration(run["duration_seconds"])
            recent.append(
                {
                    "run_id": run["id"],
                    "workflow_id": run["workflow_id"],
                    "agent_name": run["workflow_name"],
                    "created_at": run["created_at"].isoformat(),
                    "direction": "web"
                    if run["mode"] in ("smallwebrtc", "webrtc")
                    else (run["call_type"] or "outbound").lower(),
                    "outcome": classify_call(
                        run["disposition"], run["is_completed"], seconds
                    ),
                    "disposition": run["disposition"],
                    "duration_seconds": seconds,
                }
            )
        return recent

    async def _setup(self, organization_id: int) -> dict[str, Any]:
        from api.services.configuration.ai_model_configuration import (
            get_resolved_ai_model_configuration,
        )

        effective = (
            await get_resolved_ai_model_configuration(organization_id=organization_id)
        ).effective
        model_ready = any(
            _key(getattr(getattr(effective, name, None), "api_key", None))
            for name in ("llm", "realtime")
        )
        workflows = await db_client.get_workflows_for_organization(organization_id)
        active_agents = sum(
            1 for w in workflows if getattr(w.status, "value", w.status) == "active"
        )
        telephony = await db_client.list_telephony_configurations(organization_id)
        campaigns = await db_client.get_campaigns(organization_id)
        running = sum(1 for c in campaigns if c.state == "running")
        _, contacts = await db_client.list_crm_contacts(organization_id, limit=1)
        documents = await db_client.get_documents_for_organization(
            organization_id, limit=1
        )
        invoices = await db_client.list_sales_documents(organization_id, kind="invoice")
        open_tasks = await db_client.list_crm_tasks(organization_id, status="open")
        automations = await db_client.list_automations(organization_id)
        return {
            "revenue_collected": round(sum(i.amount_paid or 0 for i in invoices), 2),
            "revenue_outstanding": round(
                sum(
                    max(0.0, (i.total or 0) - (i.amount_paid or 0))
                    for i in invoices
                    if i.status not in ("void", "draft")
                ),
                2,
            ),
            "currency": invoices[0].currency if invoices else "INR",
            "open_tasks": len(open_tasks),
            "active_automations": sum(1 for a in automations if a.is_active),
            "model_configured": model_ready,
            "telephony_configured": bool(telephony),
            "active_agents": active_agents,
            "campaigns_total": len(campaigns),
            "campaigns_running": running,
            "crm_contacts": contacts,
            "has_documents": bool(documents),
        }
