import csv
import hashlib
from datetime import UTC, datetime, time, timedelta
from io import StringIO
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

import httpx
from loguru import logger

from api.db import db_client
from api.services.campaign.source_sync import (
    CampaignSourceSyncService,
    ValidationError,
    ValidationResult,
)
from api.services.storage import storage_fs


class CSVSyncService(CampaignSourceSyncService):
    """Implementation for CSV file synchronization"""

    GREETING_OVERRIDE_TYPE_COLUMN = "greeting_override_type"
    GREETING_OVERRIDE_TEXT_COLUMN = "greeting_override_text"
    GREETING_OVERRIDE_RECORDING_ID_COLUMN = "greeting_override_recording_id"

    @staticmethod
    def _next_allowed_call_time(
        candidate: datetime, schedule_config: dict | None
    ) -> datetime:
        """Move a contact's due time into the next configured calling window."""
        if not schedule_config or not schedule_config.get("enabled"):
            return candidate

        slots = schedule_config.get("slots") or []
        if not slots:
            return candidate
        try:
            timezone = ZoneInfo(schedule_config.get("timezone", "UTC"))
        except Exception:
            return candidate

        local_candidate = candidate.astimezone(timezone)
        for offset in range(3700):
            day = local_candidate.date() + timedelta(days=offset)
            for slot in sorted(
                (s for s in slots if s.get("day_of_week") in (-1, day.weekday())),
                key=lambda s: s.get("start_time", ""),
            ):
                try:
                    start_time = time.fromisoformat(slot["start_time"])
                    end_time = time.fromisoformat(slot["end_time"])
                except (KeyError, TypeError, ValueError):
                    continue

                window_start = datetime.combine(day, start_time, tzinfo=timezone)
                window_end = datetime.combine(day, end_time, tzinfo=timezone)
                due_time = max(local_candidate, window_start)
                if due_time < window_end:
                    return due_time.astimezone(UTC)

        raise ValueError("Campaign schedule has no valid calling window")

    @classmethod
    def _get_contact_schedule(
        cls, campaign, contact_count: int
    ) -> list[datetime] | None:
        metadata = campaign.orchestrator_metadata or {}
        interval_minutes = metadata.get("call_interval_minutes")
        if not isinstance(interval_minutes, int) or interval_minutes < 1:
            return None

        cursor = campaign.started_at or datetime.now(UTC)
        if cursor.tzinfo is None:
            cursor = cursor.replace(tzinfo=UTC)
        schedule_config = metadata.get("schedule_config")
        scheduled_times: list[datetime] = []
        for _ in range(contact_count):
            cursor = cls._next_allowed_call_time(cursor, schedule_config)
            scheduled_times.append(cursor)
            cursor += timedelta(minutes=interval_minutes)
        return scheduled_times

    @classmethod
    def _build_context_variables(
        cls, headers: List[str], row_values: List[str]
    ) -> Dict[str, Any]:
        """Convert a flat CSV row into the initial context used by a campaign call."""
        padded_row = row_values + [""] * (len(headers) - len(row_values))
        context_vars: Dict[str, Any] = dict(zip(headers, padded_row))

        override_type = (
            context_vars.pop(cls.GREETING_OVERRIDE_TYPE_COLUMN, "").strip().lower()
        )
        override_text = context_vars.pop(cls.GREETING_OVERRIDE_TEXT_COLUMN, "")
        recording_id = context_vars.pop(
            cls.GREETING_OVERRIDE_RECORDING_ID_COLUMN, ""
        ).strip()

        if override_type == "text" and override_text.strip():
            context_vars["greeting_override"] = {
                "type": "text",
                "text": override_text,
            }
        elif override_type == "audio" and recording_id:
            context_vars["greeting_override"] = {
                "type": "audio",
                "recording_id": recording_id,
            }

        return context_vars

    async def _fetch_csv_data(self, file_key: str) -> List[List[str]]:
        """Download and parse CSV file from storage. Returns all rows including header."""
        signed_url = await storage_fs.aget_signed_url(
            file_key, expiration=3600, use_internal_endpoint=True
        )

        if not signed_url:
            raise ValueError(f"Failed to access CSV file: {file_key}")

        async with httpx.AsyncClient() as client:
            try:
                response = await client.get(signed_url)
                response.raise_for_status()
                csv_content = response.text
            except httpx.HTTPError as e:
                logger.error(f"Failed to download CSV file: {e} for url: {signed_url}")
                raise ValueError(f"Failed to download CSV file from storage: {str(e)}")

        return self._parse_csv(csv_content)

    async def validate_source(
        self,
        source_id: str,
        organization_id: Optional[int] = None,
        *,
        require_e164: bool = True,
    ) -> ValidationResult:
        """Validate a CSV source file for campaign creation."""
        try:
            csv_data = await self._fetch_csv_data(source_id)
        except ValueError as e:
            return ValidationResult(
                is_valid=False,
                error=ValidationError(message=str(e)),
            )

        if not csv_data or len(csv_data) < 2:
            return ValidationResult(
                is_valid=False,
                error=ValidationError(
                    message="CSV file must have a header row and at least one data row"
                ),
            )

        headers = csv_data[0]
        data_rows = csv_data[1:]

        return self.validate_source_data(headers, data_rows, require_e164=require_e164)

    async def sync_source_data(self, campaign_id: int) -> int:
        """
        Fetches data from CSV file in S3/MinIO and creates queued_runs
        """
        # Get campaign
        campaign = await db_client.get_campaign_by_id(campaign_id)
        if not campaign:
            raise ValueError(f"Campaign {campaign_id} not found")

        file_key = campaign.source_id
        csv_data = await self._fetch_csv_data(file_key)

        if not csv_data or len(csv_data) < 2:
            logger.warning(f"No data found in CSV for campaign {campaign_id}")
            return 0

        headers = self.normalize_headers(csv_data[0])
        rows = csv_data[1:]

        # Create hash of file_key for consistent source_uuid prefix
        file_hash = hashlib.md5(file_key.encode()).hexdigest()[:8]

        # Convert to queued_runs
        queued_runs = []
        for idx, row_values in enumerate(rows, 1):
            context_vars = self._build_context_variables(headers, row_values)

            # Skip if no phone number
            if not context_vars.get("phone_number"):
                logger.debug(f"Skipping row {idx}: no phone_number")
                continue

            # Generate unique source UUID: csv_{hash(source_id)}_row_{idx}
            source_uuid = f"csv_{file_hash}_row_{idx}"

            queued_runs.append(
                {
                    "campaign_id": campaign_id,
                    "source_uuid": source_uuid,
                    "context_variables": context_vars,
                    "state": "queued",
                }
            )

        scheduled_times = self._get_contact_schedule(campaign, len(queued_runs))
        if scheduled_times is not None:
            for queued_run, scheduled_for in zip(queued_runs, scheduled_times):
                queued_run["scheduled_for"] = scheduled_for

        # Bulk insert
        if queued_runs:
            await db_client.bulk_create_queued_runs(queued_runs)
            logger.info(
                f"Created {len(queued_runs)} queued runs for campaign {campaign_id}"
            )

        # Update campaign total_rows
        await db_client.update_campaign(
            campaign_id=campaign_id,
            total_rows=len(queued_runs),
            source_sync_status="completed",
        )

        return len(queued_runs)

    def _parse_csv(self, csv_content: str) -> List[List[str]]:
        """Parse CSV content into rows"""
        try:
            csv_file = StringIO(csv_content)
            reader = csv.reader(csv_file)
            return list(reader)
        except Exception as e:
            logger.error(f"Failed to parse CSV: {e}")
            raise ValueError(f"Invalid CSV format: {str(e)}")
