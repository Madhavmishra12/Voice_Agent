"""Products, quotes and invoices."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.automations.engine import emit_automation_event
from api.services.sales_documents import (
    compute_totals,
    format_number,
    payment_status,
    statuses_for,
)

router = APIRouter(tags=["Business"])
User = Annotated[UserModel, Depends(get_user_with_selected_organization)]


def _org(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


def _currency(value: str) -> str:
    value = (value or "").strip().upper()
    if len(value) != 3 or not value.isalpha():
        raise ValueError("Use a 3-letter currency code, e.g. INR or USD.")
    return value


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------
class ProductInput(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    sku: str | None = Field(default=None, max_length=80)
    description: str = Field(default="", max_length=4000)
    unit_price: float = Field(default=0, ge=0, le=1e11)
    currency: str = "INR"
    tax_rate: float = Field(default=0, ge=0, le=100)
    unit: str = Field(default="unit", min_length=1, max_length=30)
    is_active: bool = True

    @field_validator("currency")
    @classmethod
    def currency_code(cls, value):
        return _currency(value)

    @field_validator("name", "sku", "description", "unit")
    @classmethod
    def trim(cls, value):
        return value.strip() if isinstance(value, str) else value


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    sku: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=4000)
    unit_price: float | None = Field(default=None, ge=0, le=1e11)
    currency: str | None = None
    tax_rate: float | None = Field(default=None, ge=0, le=100)
    unit: str | None = Field(default=None, min_length=1, max_length=30)
    is_active: bool | None = None

    @field_validator("currency")
    @classmethod
    def currency_code(cls, value):
        return None if value is None else _currency(value)


class ProductResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    sku: str | None
    description: str
    unit_price: float
    currency: str
    tax_rate: float
    unit: str
    is_active: bool
    created_at: datetime | None
    updated_at: datetime | None


@router.get("/products", response_model=list[ProductResponse])
async def list_products(
    user: User,
    search: Annotated[str | None, Query(max_length=120)] = None,
    active_only: bool = False,
):
    return await db_client.list_products(
        _org(user), search=search, include_inactive=not active_only
    )


@router.post("/products", response_model=ProductResponse, status_code=201)
async def create_product(request: ProductInput, user: User):
    return await db_client.create_product(_org(user), request.model_dump())


@router.patch("/products/{product_id}", response_model=ProductResponse)
async def update_product(product_id: int, request: ProductUpdate, user: User):
    changes = request.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="No changes were provided.")
    if "name" in changes and not (changes["name"] or "").strip():
        raise HTTPException(status_code=422, detail="Product name cannot be empty.")
    product = await db_client.update_product(product_id, _org(user), changes)
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found.")
    return product


@router.delete("/products/{product_id}", status_code=204)
async def delete_product(product_id: int, user: User):
    if not await db_client.delete_product(product_id, _org(user)):
        raise HTTPException(status_code=404, detail="Product not found.")
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Quotes & invoices
# ---------------------------------------------------------------------------
Kind = Literal["quote", "invoice"]


class LineItem(BaseModel):
    product_id: int | None = None
    description: str = Field(default="", max_length=500)
    quantity: float = Field(default=1, ge=0, le=1e7)
    unit_price: float = Field(default=0, ge=0, le=1e11)
    tax_rate: float = Field(default=0, ge=0, le=100)


class DocumentInput(BaseModel):
    kind: Kind
    contact_id: int | None = None
    customer_name: str = Field(default="", max_length=200)
    customer_email: str | None = Field(default=None, max_length=320)
    customer_phone: str | None = Field(default=None, max_length=40)
    customer_address: str = Field(default="", max_length=2000)
    currency: str = "INR"
    items: list[LineItem] = Field(default_factory=list, max_length=200)
    discount: float = Field(default=0, ge=0, le=1e11)
    issue_date: datetime | None = None
    due_date: datetime | None = None
    notes: str = Field(default="", max_length=4000)
    terms: str = Field(default="", max_length=4000)
    status: str | None = None

    @field_validator("currency")
    @classmethod
    def currency_code(cls, value):
        return _currency(value)


class DocumentUpdate(BaseModel):
    contact_id: int | None = None
    customer_name: str | None = Field(default=None, max_length=200)
    customer_email: str | None = Field(default=None, max_length=320)
    customer_phone: str | None = Field(default=None, max_length=40)
    customer_address: str | None = Field(default=None, max_length=2000)
    currency: str | None = None
    items: list[LineItem] | None = Field(default=None, max_length=200)
    discount: float | None = Field(default=None, ge=0, le=1e11)
    issue_date: datetime | None = None
    due_date: datetime | None = None
    notes: str | None = Field(default=None, max_length=4000)
    terms: str | None = Field(default=None, max_length=4000)
    status: str | None = None

    @field_validator("currency")
    @classmethod
    def currency_code(cls, value):
        return None if value is None else _currency(value)


class PaymentInput(BaseModel):
    amount: float = Field(gt=0, le=1e11)


class DocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: str
    number: str
    status: str
    contact_id: int | None
    customer_name: str
    customer_email: str | None
    customer_phone: str | None
    customer_address: str
    currency: str
    items: list[dict]
    subtotal: float
    discount: float
    tax_total: float
    total: float
    amount_paid: float
    issue_date: datetime | None
    due_date: datetime | None
    notes: str
    terms: str
    source_document_id: int | None
    created_at: datetime | None
    updated_at: datetime | None


async def _check_contact(organization_id: int, contact_id: int | None):
    if contact_id is None:
        return None
    contact = await db_client.get_crm_contact(contact_id, organization_id)
    if contact is None:
        raise HTTPException(status_code=404, detail="Lead not found.")
    return contact


async def _check_products(organization_id: int, items: list[dict]) -> None:
    for item in items:
        product_id = item.get("product_id")
        if product_id and not await db_client.get_product(
            int(product_id), organization_id
        ):
            raise HTTPException(status_code=404, detail="Product not found.")


async def _next_number(organization_id: int, kind: str) -> str:
    sequence = await db_client.next_sales_document_sequence(organization_id, kind)
    for offset in range(50):
        number = format_number(kind, sequence + offset)
        if not await db_client.sales_document_number_exists(
            organization_id, kind, number
        ):
            return number
    raise HTTPException(status_code=409, detail="Could not allocate a number.")


async def _emit_status(organization_id: int, document, previous: str | None) -> None:
    if previous == document.status:
        return
    await emit_automation_event(
        organization_id,
        "document_status_changed",
        {
            "document_id": document.id,
            "kind": document.kind,
            "number": document.number,
            "status": document.status,
            "previous_status": previous,
            "total": document.total,
            "currency": document.currency,
            "contact_id": document.contact_id,
            "name": document.customer_name,
            "phone": document.customer_phone,
            "email": document.customer_email,
        },
    )


@router.get("/sales/documents", response_model=list[DocumentResponse])
async def list_documents(
    user: User,
    kind: Kind | None = None,
    status_filter: Annotated[str | None, Query(alias="status", max_length=20)] = None,
    contact_id: int | None = None,
    search: Annotated[str | None, Query(max_length=120)] = None,
):
    return await db_client.list_sales_documents(
        _org(user),
        kind=kind,
        status=status_filter,
        contact_id=contact_id,
        search=search,
    )


@router.get("/sales/documents/{document_id}", response_model=DocumentResponse)
async def get_document(document_id: int, user: User):
    document = await db_client.get_sales_document(document_id, _org(user))
    if document is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    return document


@router.post(
    "/sales/documents",
    response_model=DocumentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_document(request: DocumentInput, user: User):
    organization_id = _org(user)
    contact = await _check_contact(organization_id, request.contact_id)
    data = request.model_dump()
    items = data.pop("items")
    await _check_products(organization_id, items)
    doc_status = data.pop("status") or "draft"
    if doc_status not in statuses_for(request.kind):
        raise HTTPException(status_code=422, detail="Invalid status.")
    if contact is not None:
        data["customer_name"] = data["customer_name"] or contact.name
        data["customer_email"] = data["customer_email"] or contact.email
        data["customer_phone"] = data["customer_phone"] or contact.phone
    if not data["customer_name"].strip():
        raise HTTPException(status_code=422, detail="Add a customer name.")
    totals = compute_totals(items, data.pop("discount"))
    document = await db_client.create_sales_document(
        organization_id,
        {
            **data,
            **totals,
            "status": doc_status,
            "number": await _next_number(organization_id, request.kind),
            "issue_date": data["issue_date"] or datetime.now(UTC),
            "created_by_user_id": user.id,
        },
    )
    await _emit_status(organization_id, document, None)
    return document


@router.patch("/sales/documents/{document_id}", response_model=DocumentResponse)
async def update_document(document_id: int, request: DocumentUpdate, user: User):
    organization_id = _org(user)
    current = await db_client.get_sales_document(document_id, organization_id)
    if current is None:
        raise HTTPException(status_code=404, detail="Document not found.")
    previous_status = current.status
    changes = request.model_dump(exclude_unset=True)
    if "contact_id" in changes:
        await _check_contact(organization_id, changes["contact_id"])
    if "status" in changes and changes["status"] not in statuses_for(current.kind):
        raise HTTPException(status_code=422, detail="Invalid status.")
    if "items" in changes or "discount" in changes:
        items = changes.pop("items", None)
        if items is None:
            items = list(current.items or [])
        await _check_products(organization_id, items)
        changes.update(compute_totals(items, changes.pop("discount", current.discount)))
    document = await db_client.update_sales_document(
        document_id, organization_id, changes
    )
    await _emit_status(organization_id, document, previous_status)
    return document


@router.post("/sales/documents/{document_id}/payments", response_model=DocumentResponse)
async def record_payment(document_id: int, request: PaymentInput, user: User):
    organization_id = _org(user)
    current = await db_client.get_sales_document(document_id, organization_id)
    if current is None or current.kind != "invoice":
        raise HTTPException(status_code=404, detail="Invoice not found.")
    if current.status == "void":
        raise HTTPException(status_code=409, detail="This invoice is void.")
    previous_status = current.status
    paid = round(min(current.total, (current.amount_paid or 0) + request.amount), 2)
    document = await db_client.update_sales_document(
        document_id,
        organization_id,
        {
            "amount_paid": paid,
            "status": payment_status(current.total, paid, previous_status),
        },
    )
    await _emit_status(organization_id, document, previous_status)
    return document


@router.post(
    "/sales/documents/{document_id}/convert",
    response_model=DocumentResponse,
    status_code=201,
)
async def convert_quote(document_id: int, user: User):
    organization_id = _org(user)
    quote = await db_client.get_sales_document(document_id, organization_id)
    if quote is None or quote.kind != "quote":
        raise HTTPException(status_code=404, detail="Quote not found.")
    invoice = await db_client.create_sales_document(
        organization_id,
        {
            "kind": "invoice",
            "number": await _next_number(organization_id, "invoice"),
            "status": "draft",
            "contact_id": quote.contact_id,
            "customer_name": quote.customer_name,
            "customer_email": quote.customer_email,
            "customer_phone": quote.customer_phone,
            "customer_address": quote.customer_address,
            "currency": quote.currency,
            "items": quote.items,
            "subtotal": quote.subtotal,
            "discount": quote.discount,
            "tax_total": quote.tax_total,
            "total": quote.total,
            "issue_date": datetime.now(UTC),
            "notes": quote.notes,
            "terms": quote.terms,
            "source_document_id": quote.id,
            "created_by_user_id": user.id,
        },
    )
    previous_status = quote.status
    if previous_status != "accepted":
        updated = await db_client.update_sales_document(
            quote.id, organization_id, {"status": "accepted"}
        )
        await _emit_status(organization_id, updated, previous_status)
    return invoice


@router.delete("/sales/documents/{document_id}", status_code=204)
async def delete_document(document_id: int, user: User):
    if not await db_client.delete_sales_document(document_id, _org(user)):
        raise HTTPException(status_code=404, detail="Document not found.")
    return Response(status_code=204)
