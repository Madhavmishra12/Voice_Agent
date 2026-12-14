from typing import Literal, Optional

from fastapi import HTTPException
from pydantic import BaseModel

from api.db import db_client
from api.db.models import UserModel
from api.schemas.ai_model_configuration import EffectiveAIModelConfiguration
from api.services.configuration.ai_model_configuration import (
    ResolvedAIModelConfiguration,
    get_resolved_ai_model_configuration,
)


class OrganizationModelServicesContext(BaseModel):
    config_source: Literal["organization_v3", "empty"]
    managed_service_version: Optional[int] = None
    uses_managed_service_v2: bool


class OrganizationContextResponse(BaseModel):
    organization_id: Optional[int] = None
    organization_provider_id: Optional[str] = None
    model_services: OrganizationModelServicesContext


async def get_organization_context(user: UserModel) -> OrganizationContextResponse:
    organization_id = user.selected_organization_id
    organization = (
        await db_client.get_organization_by_id(organization_id)
        if organization_id
        else None
    )

    try:
        resolved = await get_resolved_ai_model_configuration(
            organization_id=organization_id,
        )
    except HTTPException as exc:
        # Self-hosted installs can retain a Fcoused-managed default from an
        # earlier setup. It is intentionally unusable while managed services
        # are disabled, but that should not hide the organization context and
        # prevent the owner from replacing it with BYOK providers in the UI.
        if exc.status_code != 422 or not str(exc.detail).startswith(
            "Fcoused-managed model services are disabled on this server."
        ):
            raise
        resolved = ResolvedAIModelConfiguration(
            effective=EffectiveAIModelConfiguration(),
            source="empty",
        )
    managed_service_version = resolved.effective.managed_service_version

    return OrganizationContextResponse(
        organization_id=organization_id,
        organization_provider_id=organization.provider_id if organization else None,
        model_services=OrganizationModelServicesContext(
            config_source=resolved.source,
            managed_service_version=managed_service_version,
            uses_managed_service_v2=(
                resolved.source == "organization_v3" and managed_service_version == 2
            ),
        ),
    )
