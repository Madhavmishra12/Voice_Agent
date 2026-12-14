from __future__ import annotations

from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import model_validator

from api.services.integrations.base import IntegrationNodeRegistration
from api.services.workflow.node_data import BaseNodeData
from api.services.workflow.node_specs._base import (
    GraphConstraints,
    NodeCategory,
    NodeExample,
    PropertyType,
)
from api.services.workflow.node_specs.model_spec import (
    build_spec,
    node_spec,
    spec_field,
)


@node_spec(
    name="google_calendar_callback",
    display_name="Google Calendar Callback",
    description=(
        "Schedule a confirmed parent callback and add a Google Calendar event when connected"
    ),
    llm_hint=(
        "Google Calendar Callback is a post-call integration. It does not participate "
        "in the conversation graph and must not be connected to other nodes."
    ),
    category=NodeCategory.integration,
    icon="CalendarClock",
    examples=[
        NodeExample(
            name="vidya_parent_callback",
            data={
                "name": "Vidya Parent Callback",
                "callback_enabled": True,
                "timezone": "Asia/Kolkata",
                "event_duration_minutes": 15,
            },
        )
    ],
    graph_constraints=GraphConstraints(
        min_incoming=0, max_incoming=0, min_outgoing=0, max_outgoing=0, max_instances=1
    ),
    property_order=("name", "callback_enabled", "timezone", "event_duration_minutes"),
    field_overrides={
        "name": {"spec_default": "Google Calendar Callback"},
        "callback_enabled": {
            "display_name": "Enabled",
            "description": (
                "Schedule an outbound call for a confirmed callback; add a calendar event when connected."
            ),
        },
        "timezone": {
            "display_name": "Default time zone",
            "description": "Used when a parent does not specify another time zone.",
            "spec_default": "Asia/Kolkata",
        },
        "event_duration_minutes": {
            "display_name": "Calendar event length (minutes)",
            "description": "Duration reserved for the parent callback on the calendar.",
            "spec_default": 15,
        },
    },
)
class GoogleCalendarCallbackNodeData(BaseNodeData):
    callback_enabled: bool = spec_field(
        default=True,
        ui_type=PropertyType.boolean,
        display_name="Enabled",
        description=(
            "Queue a confirmed callback; add a calendar event when Google Calendar is connected."
        ),
    )
    timezone: str = spec_field(
        default="Asia/Kolkata",
        ui_type=PropertyType.string,
        display_name="Default time zone",
        description="IANA timezone used when the parent does not specify one.",
    )
    event_duration_minutes: int = spec_field(
        default=15,
        ge=5,
        le=60,
        ui_type=PropertyType.number,
        display_name="Calendar event length (minutes)",
        description="Duration reserved on Google Calendar for the callback.",
    )

    @model_validator(mode="after")
    def _valid_timezone(self) -> "GoogleCalendarCallbackNodeData":
        try:
            ZoneInfo(self.timezone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown IANA timezone: {self.timezone}") from exc
        return self


SPEC = build_spec(GoogleCalendarCallbackNodeData)
NODE = IntegrationNodeRegistration(
    type_name="google_calendar_callback",
    data_model=GoogleCalendarCallbackNodeData,
    node_spec=SPEC,
)
