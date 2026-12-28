from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from api.db import db_client
from api.db.models import UserModel
from api.enums import OrganizationConfigurationKey
from api.services.auth.depends import get_user_with_selected_organization
from api.services.automations.engine import contact_event, emit_automation_event

router = APIRouter(prefix="/crm", tags=["CRM"])
DEFAULT_STAGES = ["New", "Contacted", "Qualified", "Won", "Lost"]
SETUP_KEY = OrganizationConfigurationKey.PRODUCT_SETUP_ONBOARDING.value


class CRMContactFields(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=320)
    company: str | None = Field(default=None, max_length=160)
    stage: str | None = Field(default=None, max_length=60)
    notes: str = Field(default="", max_length=4000)

    @field_validator("name", "phone", "email", "company", "stage", "notes")
    @classmethod
    def trim_values(cls, value):
        return value.strip() if isinstance(value, str) else value


class CRMContactCreate(CRMContactFields):
    @field_validator("name")
    @classmethod
    def require_name(cls, value):
        if not value.strip():
            raise ValueError("Contact name cannot be empty.")
        return value.strip()

    @model_validator(mode="after")
    def require_contact_method(self):
        if not self.phone and not self.email:
            raise ValueError("Add a phone number or email address.")
        if self.email and "@" not in self.email:
            raise ValueError("Enter a valid email address.")
        return self


class CRMContactUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=320)
    company: str | None = Field(default=None, max_length=160)
    stage: str | None = Field(default=None, max_length=60)
    notes: str | None = Field(default=None, max_length=4000)

    @field_validator("name", "phone", "email", "company", "stage", "notes")
    @classmethod
    def trim_values(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("name")
    @classmethod
    def require_name(cls, value):
        if value is None:
            return value
        if not value.strip():
            raise ValueError("Contact name cannot be empty.")
        return value.strip()


class CRMContactResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_user_id: int | None
    owner_email: str | None = None
    name: str
    phone: str | None
    email: str | None
    company: str | None
    stage: str
    source: str
    notes: str
    call_count: int = 0
    last_call_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class CRMContactListResponse(BaseModel):
    contacts: list[CRMContactResponse]
    total: int
    stages: list[str]
    stage_counts: dict[str, int]
    stage_colors: dict[str, str] = Field(default_factory=dict)


async def _pipeline_stage_colors(organization_id: int) -> dict[str, str]:
    """Colors chosen per funnel stage during onboarding, keyed by stage name."""
    row = await db_client.get_configuration(organization_id, SETUP_KEY)
    value = row.value if row is not None and isinstance(row.value, dict) else {}
    answers = value.get("answers", {}) if isinstance(value, dict) else {}
    funnel = answers.get("4", {}) if isinstance(answers, dict) else {}
    if not isinstance(funnel, dict):
        return {}
    raw_stages = funnel.get("stages")
    colors = funnel.get("stage_colors")
    if not isinstance(raw_stages, str) or not isinstance(colors, list):
        return {}
    stages = [part.strip() for part in raw_stages.splitlines() if part.strip()]
    return {
        stage: color
        for stage, color in zip(stages, colors, strict=False)
        if isinstance(color, str) and color.startswith("#") and len(color) <= 9
    }


async def _pipeline_stages(organization_id: int) -> list[str]:
    row = await db_client.get_configuration(organization_id, SETUP_KEY)
    value = row.value if row is not None and isinstance(row.value, dict) else {}
    answers = value.get("answers", {}) if isinstance(value, dict) else {}
    funnel = answers.get("4", {}) if isinstance(answers, dict) else {}
    raw_stages = funnel.get("stages") if isinstance(funnel, dict) else None
    if isinstance(raw_stages, str):
        stages = [part.strip() for part in raw_stages.splitlines() if part.strip()]
        if stages:
            return stages[:15]
    return DEFAULT_STAGES


def _organization_id(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


@router.get("/contacts", response_model=CRMContactListResponse)
async def list_contacts(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
    search: Annotated[str | None, Query(max_length=160)] = None,
    stage: Annotated[str | None, Query(max_length=60)] = None,
    created_from: datetime | None = None,
    created_to: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CRMContactListResponse:
    organization_id = _organization_id(user)
    contacts, total = await db_client.list_crm_contacts(
        organization_id,
        search=search.strip() if search else None,
        stage=stage,
        created_from=created_from,
        created_to=created_to,
        limit=limit,
        offset=offset,
    )
    stages = await _pipeline_stages(organization_id)
    stage_counts = await db_client.get_crm_stage_counts(organization_id)
    stages.extend(stage for stage in stage_counts if stage not in stages)
    activity_by_phone = await db_client.get_crm_call_activity(
        organization_id, [contact.phone for contact in contacts if contact.phone]
    )
    owner_emails = await db_client.get_crm_owner_emails(
        list({contact.owner_user_id for contact in contacts if contact.owner_user_id})
    )
    formatted_contacts = []
    for contact in contacts:
        normalized_phone = "".join(
            character for character in (contact.phone or "") if character.isdigit()
        )
        formatted_contacts.append(
            CRMContactResponse.model_validate(contact).model_copy(
                update={
                    "owner_email": owner_emails.get(contact.owner_user_id),
                    **activity_by_phone.get(normalized_phone, {}),
                }
            )
        )
    return CRMContactListResponse(
        contacts=formatted_contacts,
        total=total,
        stages=stages,
        stage_counts=stage_counts,
        stage_colors=await _pipeline_stage_colors(organization_id),
    )


@router.post(
    "/contacts", response_model=CRMContactResponse, status_code=status.HTTP_201_CREATED
)
async def create_contact(
    request: CRMContactCreate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CRMContactResponse:
    organization_id = _organization_id(user)
    stages = await _pipeline_stages(organization_id)
    stage = request.stage or stages[0]
    if stage not in stages:
        raise HTTPException(
            status_code=422,
            detail="Choose a stage from this workspace's lead pipeline.",
        )
    if request.email and "@" not in request.email:
        raise HTTPException(status_code=422, detail="Enter a valid email address.")
    contact = await db_client.create_crm_contact(
        organization_id=organization_id,
        owner_user_id=user.id,
        name=request.name,
        phone=request.phone or None,
        email=request.email.lower() if request.email else None,
        company=request.company or None,
        stage=stage,
        source="manual",
        notes=request.notes,
    )
    await emit_automation_event(organization_id, "lead_created", contact_event(contact))
    return CRMContactResponse.model_validate(contact).model_copy(
        update={"owner_email": user.email}
    )


@router.patch("/contacts/{contact_id}", response_model=CRMContactResponse)
async def update_contact(
    contact_id: int,
    request: CRMContactUpdate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CRMContactResponse:
    organization_id = _organization_id(user)
    changes = request.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes were provided.")
    if "stage" in changes and changes["stage"] not in await _pipeline_stages(
        organization_id
    ):
        raise HTTPException(
            status_code=422,
            detail="Choose a stage from this workspace's lead pipeline.",
        )
    if "name" in changes and (changes["name"] is None or not changes["name"].strip()):
        raise HTTPException(status_code=422, detail="Contact name cannot be empty.")
    current = await db_client.get_crm_contact(contact_id, organization_id)
    if current is None:
        raise HTTPException(status_code=404, detail="Contact not found.")
    next_phone = changes.get("phone", current.phone)
    next_email = changes.get("email", current.email)
    if not next_phone and not next_email:
        raise HTTPException(
            status_code=422,
            detail="A contact must have a phone number or email address.",
        )
    if changes.get("email"):
        if "@" not in changes["email"]:
            raise HTTPException(status_code=422, detail="Enter a valid email address.")
        changes["email"] = changes["email"].lower()
    for field in ("phone", "email", "company"):
        if field in changes and changes[field] == "":
            changes[field] = None
    contact = await db_client.update_crm_contact(contact_id, organization_id, **changes)
    if contact is None:
        raise HTTPException(status_code=404, detail="Contact not found.")
    if "stage" in changes and changes["stage"] != current.stage:
        await emit_automation_event(
            organization_id,
            "lead_stage_changed",
            {
                **contact_event(contact),
                "from_stage": current.stage,
                "to_stage": contact.stage,
            },
        )
    owner_emails = await db_client.get_crm_owner_emails(
        [contact.owner_user_id] if contact.owner_user_id else []
    )
    return CRMContactResponse.model_validate(contact).model_copy(
        update={"owner_email": owner_emails.get(contact.owner_user_id)}
    )


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> None:
    deleted = await db_client.delete_crm_contact(contact_id, _organization_id(user))
    if not deleted:
        raise HTTPException(status_code=404, detail="Contact not found.")


# ----- Team members ----------------------------------------------------------


class CRMMemberResponse(BaseModel):
    id: int
    email: str | None


@router.get("/members", response_model=list[CRMMemberResponse])
async def list_members(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> list[CRMMemberResponse]:
    members = await db_client.get_organization_users(_organization_id(user))
    return [CRMMemberResponse(id=member.id, email=member.email) for member in members]


# ----- Tasks -----------------------------------------------------------------

TaskStatus = Literal["open", "in_progress", "done"]
TaskPriority = Literal["low", "medium", "high"]


class CRMTaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=4000)
    contact_id: int | None = None
    assignee_user_id: int | None = None
    status: TaskStatus = "open"
    priority: TaskPriority = "medium"
    due_at: datetime | None = None

    @field_validator("title", "description")
    @classmethod
    def trim_values(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("title")
    @classmethod
    def require_title(cls, value):
        if not value:
            raise ValueError("Task title cannot be empty.")
        return value


class CRMTaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    contact_id: int | None = None
    assignee_user_id: int | None = None
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    due_at: datetime | None = None

    @field_validator("title", "description")
    @classmethod
    def trim_values(cls, value):
        return value.strip() if isinstance(value, str) else value


class CRMTaskResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    contact_id: int | None
    contact_name: str | None = None
    created_by_user_id: int | None
    assignee_user_id: int | None
    assignee_email: str | None = None
    title: str
    description: str
    status: str
    priority: str
    due_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


async def _validate_task_links(
    organization_id: int, contact_id: int | None, assignee_user_id: int | None
) -> str | None:
    """Ensure linked contact and assignee belong to this workspace; return contact name."""
    contact_name = None
    if contact_id is not None:
        contact = await db_client.get_crm_contact(contact_id, organization_id)
        if contact is None:
            raise HTTPException(status_code=404, detail="Contact not found.")
        contact_name = contact.name
    if assignee_user_id is not None:
        members = await db_client.get_organization_users(organization_id)
        if assignee_user_id not in {member.id for member in members}:
            raise HTTPException(
                status_code=404, detail="Assignee is not a member of this workspace."
            )
    return contact_name


async def _task_response(task, contact_name: str | None) -> CRMTaskResponse:
    emails = await db_client.get_crm_owner_emails(
        [task.assignee_user_id] if task.assignee_user_id else []
    )
    return CRMTaskResponse.model_validate(task).model_copy(
        update={
            "contact_name": contact_name,
            "assignee_email": emails.get(task.assignee_user_id),
        }
    )


@router.get("/tasks", response_model=list[CRMTaskResponse])
async def list_tasks(
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
    contact_id: int | None = None,
    status_filter: Annotated[TaskStatus | None, Query(alias="status")] = None,
    priority: TaskPriority | None = None,
    assignee_user_id: int | None = None,
    due_from: datetime | None = None,
    due_to: datetime | None = None,
) -> list[CRMTaskResponse]:
    organization_id = _organization_id(user)
    rows = await db_client.list_crm_tasks(
        organization_id,
        contact_id=contact_id,
        status=status_filter,
        priority=priority,
        assignee_user_id=assignee_user_id,
        due_from=due_from,
        due_to=due_to,
    )
    emails = await db_client.get_crm_owner_emails(
        list({task.assignee_user_id for task, _ in rows if task.assignee_user_id})
    )
    return [
        CRMTaskResponse.model_validate(task).model_copy(
            update={
                "contact_name": contact_name,
                "assignee_email": emails.get(task.assignee_user_id),
            }
        )
        for task, contact_name in rows
    ]


@router.post(
    "/tasks", response_model=CRMTaskResponse, status_code=status.HTTP_201_CREATED
)
async def create_task(
    request: CRMTaskCreate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CRMTaskResponse:
    organization_id = _organization_id(user)
    contact_name = await _validate_task_links(
        organization_id, request.contact_id, request.assignee_user_id
    )
    task = await db_client.create_crm_task(
        organization_id=organization_id,
        created_by_user_id=user.id,
        **request.model_dump(),
    )
    return await _task_response(task, contact_name)


@router.patch("/tasks/{task_id}", response_model=CRMTaskResponse)
async def update_task(
    task_id: int,
    request: CRMTaskUpdate,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> CRMTaskResponse:
    organization_id = _organization_id(user)
    changes = request.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes were provided.")
    if "title" in changes and not changes["title"]:
        raise HTTPException(status_code=422, detail="Task title cannot be empty.")
    current = await db_client.get_crm_task(task_id, organization_id)
    if current is None:
        raise HTTPException(status_code=404, detail="Task not found.")
    contact_name = await _validate_task_links(
        organization_id,
        changes.get("contact_id", current.contact_id),
        changes.get("assignee_user_id") if "assignee_user_id" in changes else None,
    )
    task = await db_client.update_crm_task(task_id, organization_id, **changes)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found.")
    return await _task_response(task, contact_name)


@router.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(
    task_id: int,
    user: Annotated[UserModel, Depends(get_user_with_selected_organization)],
) -> None:
    deleted = await db_client.delete_crm_task(task_id, _organization_id(user))
    if not deleted:
        raise HTTPException(status_code=404, detail="Task not found.")
