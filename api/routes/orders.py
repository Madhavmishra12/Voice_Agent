"""Customer orders: taken by AI agents on calls, or added by hand."""

from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.orders import capture

router = APIRouter(prefix="/orders", tags=["Orders"])
User = Annotated[UserModel, Depends(get_user_with_selected_organization)]

Status = Literal["new", "confirmed", "preparing", "ready", "completed", "cancelled"]
Fulfilment = Literal["pickup", "delivery"]
Payment = Literal["", "cash", "upi", "card", "advance_upi"]


def _org(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


class OrderItem(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    quantity: float = Field(default=1, gt=0, le=100000)
    unit: str = Field(default="", max_length=30)
    details: str = Field(default="", max_length=1000)
    price: float | None = Field(default=None, ge=0, le=1e9)


class OrderInput(BaseModel):
    customer_name: str = Field(default="", max_length=200)
    customer_phone: str | None = Field(default=None, max_length=40)
    contact_id: int | None = None
    items: list[OrderItem] = Field(default_factory=list, max_length=100)
    needed_at: datetime | None = None
    needed_text: str = Field(default="", max_length=200)
    fulfilment: Fulfilment = "pickup"
    address: str = Field(default="", max_length=2000)
    total: float | None = Field(default=None, ge=0, le=1e9)
    payment_method: Payment = ""
    notes: str = Field(default="", max_length=4000)
    status: Status = "new"


class OrderUpdate(BaseModel):
    customer_name: str | None = Field(default=None, max_length=200)
    customer_phone: str | None = Field(default=None, max_length=40)
    items: list[OrderItem] | None = Field(default=None, max_length=100)
    needed_at: datetime | None = None
    clear_needed_at: bool = False
    needed_text: str | None = Field(default=None, max_length=200)
    fulfilment: Fulfilment | None = None
    address: str | None = Field(default=None, max_length=2000)
    total: float | None = Field(default=None, ge=0, le=1e9)
    payment_method: Payment | None = None
    notes: str | None = Field(default=None, max_length=4000)
    status: Status | None = None
    needs_review: bool | None = None


class OrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    number: str
    status: str
    source: str
    contact_id: int | None
    workflow_run_id: int | None
    workflow_id: int | None
    customer_name: str
    customer_phone: str | None
    items: list[dict]
    needed_at: datetime | None
    needed_text: str
    fulfilment: str
    address: str
    total: float | None
    currency: str
    payment_method: str
    notes: str
    needs_review: bool
    review_reason: str
    created_at: datetime | None
    updated_at: datetime | None


class OrderSettings(BaseModel):
    workflow_ids: list[int] = Field(default_factory=list, max_length=50)
    prefix: str = Field(default="ORD", max_length=8)


@router.get("/settings", response_model=OrderSettings)
async def get_order_settings(user: User):
    return await capture.get_settings(_org(user))


@router.put("/settings", response_model=OrderSettings)
async def save_order_settings(request: OrderSettings, user: User):
    try:
        return await capture.save_settings(
            _org(user), request.workflow_ids, request.prefix
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("", response_model=list[OrderResponse])
async def list_orders(
    user: User,
    status: Status | None = None,
    contact_id: int | None = None,
    search: str | None = Query(default=None, max_length=100),
    day: Literal["today", "tomorrow", "upcoming"] | None = None,
):
    organization_id = _org(user)
    needed_from = needed_to = None
    if day:
        tz = await capture._timezone(organization_id)
        start = datetime.now(tz).replace(hour=0, minute=0, second=0, microsecond=0)
        if day == "tomorrow":
            start += timedelta(days=1)
        needed_from = start
        needed_to = None if day == "upcoming" else start + timedelta(days=1)
    return await db_client.list_orders(
        organization_id,
        status=status,
        contact_id=contact_id,
        search=search,
        needed_from=needed_from,
        needed_to=needed_to,
    )


@router.get("/{order_id}", response_model=OrderResponse)
async def get_order(order_id: int, user: User):
    order = await db_client.get_order(order_id, _org(user))
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.post("", response_model=OrderResponse, status_code=201)
async def create_order(request: OrderInput, user: User):
    organization_id = _org(user)
    if request.contact_id is not None:
        contact = await db_client.get_crm_contact(request.contact_id, organization_id)
        if contact is None:
            raise HTTPException(status_code=404, detail="Lead not found")
    values = request.model_dump()
    values["items"] = [item.model_dump() for item in request.items]
    settings = await capture.get_settings(organization_id)
    return await db_client.create_order(
        organization_id, {**values, "source": "manual"}, prefix=settings["prefix"]
    )


@router.patch("/{order_id}", response_model=OrderResponse)
async def update_order(order_id: int, request: OrderUpdate, user: User):
    values = request.model_dump(exclude_unset=True)
    clear = values.pop("clear_needed_at", False)
    if clear:
        values["needed_at"] = None
    elif values.get("needed_at", 0) is None:
        values.pop("needed_at")
    if request.items is not None:
        values["items"] = [item.model_dump() for item in request.items]
    order = await db_client.update_order(order_id, _org(user), values)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return order


@router.delete("/{order_id}", status_code=204)
async def delete_order(order_id: int, user: User):
    if not await db_client.delete_order(order_id, _org(user)):
        raise HTTPException(status_code=404, detail="Order not found")
    return Response(status_code=204)
