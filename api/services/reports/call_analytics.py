"""Voice-call analytics for one workflow and its saved call artifacts."""

import math
from collections import Counter
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from api.db import db_client
from api.utils.recording_artifacts import has_recording_track

_DURATION_BUCKETS = (
    ("0-10", 0, 10),
    ("10-30", 10, 30),
    ("30-60", 30, 60),
    ("60-120", 60, 120),
    ("120-180", 120, 180),
    (">180", 180, None),
)


def _duration(value: Any) -> float | None:
    try:
        seconds = float(value)
    except (TypeError, ValueError):
        return None
    return seconds if math.isfinite(seconds) and seconds >= 0 else None


class CallAnalyticsService:
    async def get_organization_call_analytics(
        self,
        *,
        organization_id: int,
        workflow_id: int | None = None,
        timezone: str,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> dict[str, Any]:
        """Aggregate calls for one organization and an optional local date range."""
        zone = ZoneInfo(timezone)
        start_utc = (
            datetime.combine(start_date, time.min, tzinfo=zone).astimezone(
                ZoneInfo("UTC")
            )
            if start_date is not None
            else None
        )
        end_utc = (
            datetime.combine(
                end_date + timedelta(days=1), time.min, tzinfo=zone
            ).astimezone(ZoneInfo("UTC"))
            if end_date is not None
            else None
        )

        runs = await db_client.get_call_analytics_runs(
            organization_id=organization_id,
            workflow_id=workflow_id,
            start_utc=start_utc,
            end_utc=end_utc,
        )

        disposition_counts: Counter[str] = Counter()
        direction_counts: Counter[str] = Counter()
        duration_counts: Counter[str] = Counter()
        durations: list[float] = []
        completed_calls = 0
        recorded_calls = 0
        transcribed_calls = 0
        transfer_count = 0

        for run in runs:
            if run["is_completed"]:
                completed_calls += 1

            if run["recording_url"] or any(
                has_recording_track(run["extra"], track)
                for track in ("mixed", "user", "bot")
            ):
                recorded_calls += 1
            conversation = (run.get("logs") or {}).get("conversation")
            if run["transcript_url"] or (
                isinstance(conversation, list) and conversation
            ):
                transcribed_calls += 1

            disposition = (run["disposition"] or "UNKNOWN").strip() or "UNKNOWN"
            disposition_counts[disposition] += 1
            if disposition.upper() == "XFER":
                transfer_count += 1

            direction = run["call_type"] or "unknown"
            direction_counts[direction] += 1

            seconds = _duration(run["duration_seconds"])
            if seconds is None:
                continue
            durations.append(seconds)
            for bucket, lower, upper in _DURATION_BUCKETS:
                if seconds >= lower and (upper is None or seconds < upper):
                    duration_counts[bucket] += 1
                    break

        total_calls = len(runs)
        duration_total = len(durations)
        dispositions = sorted(
            disposition_counts.items(), key=lambda item: (-item[1], item[0])
        )
        if len(dispositions) > 8:
            top = dispositions[:7]
            top.append(("Other", sum(count for _, count in dispositions[7:])))
            dispositions = top

        return {
            "start_date": start_date.isoformat() if start_date else None,
            "end_date": end_date.isoformat() if end_date else None,
            "timezone": timezone,
            "metrics": {
                "total_calls": total_calls,
                "completed_calls": completed_calls,
                "recorded_calls": recorded_calls,
                "transcribed_calls": transcribed_calls,
                "recording_coverage_percent": round(
                    recorded_calls / total_calls * 100, 1
                )
                if total_calls
                else 0,
                "transcript_coverage_percent": round(
                    transcribed_calls / total_calls * 100, 1
                )
                if total_calls
                else 0,
                "average_duration_seconds": round(sum(durations) / duration_total, 1)
                if duration_total
                else 0,
                "total_talk_time_seconds": round(sum(durations), 1),
                "calls_with_duration": duration_total,
                "transfer_count": transfer_count,
            },
            "disposition_distribution": [
                {
                    "disposition": label,
                    "count": count,
                    "percentage": round(count / total_calls * 100, 1)
                    if total_calls
                    else 0,
                }
                for label, count in dispositions
            ],
            "call_duration_distribution": [
                {
                    "bucket": bucket,
                    "range_start": lower,
                    "range_end": upper,
                    "count": duration_counts[bucket],
                    "percentage": round(
                        duration_counts[bucket] / duration_total * 100, 1
                    )
                    if duration_total
                    else 0,
                }
                for bucket, lower, upper in _DURATION_BUCKETS
            ],
            "direction_distribution": [
                {
                    "direction": direction,
                    "count": count,
                    "percentage": round(count / total_calls * 100, 1)
                    if total_calls
                    else 0,
                }
                for direction, count in sorted(direction_counts.items())
            ],
        }
