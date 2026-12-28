from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class OrganizationSetupOnboardingState(BaseModel):
    """Resumable, organization-scoped state for the first-run setup wizard."""

    current_step: int = Field(default=1, ge=1, le=10)
    completed_steps: list[int] = Field(default_factory=list)
    # Each step owns one object (business, industry, AI questions, funnel,
    # WhatsApp, caller, leads, terms, launch, and campaign as step "10"). Keeping this JSON flexible lets
    # us add optional setup fields without a migration for every wizard revision.
    answers: dict[str, dict[str, Any]] = Field(default_factory=dict)
    completed_at: datetime | None = None
    updated_at: datetime | None = None
    # Set when setup is restarted for a workspace that already has agents, so
    # sign-in sends the member back through the wizard.
    restarted_at: datetime | None = None


class OrganizationSetupOnboardingUpdate(BaseModel):
    current_step: int | None = Field(default=None, ge=1, le=10)
    step: int | None = Field(default=None, ge=1, le=10)
    completed_step: int | None = Field(default=None, ge=1, le=10)
    # A step save replaces that step's payload while preserving other steps.
    answers: dict[str, Any] | None = None


class OrganizationSetupOnboardingComplete(BaseModel):
    completed_at: datetime
