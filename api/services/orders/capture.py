"""Turn a finished call into an order and a lead.

An organization picks which agents take orders (``ORDER_CAPTURE`` setting).
After such an agent's call ends, the conversation is read once by the model,
which returns the order as JSON. The caller is matched to a CRM lead by phone
number (or a new lead is made), the order is saved and linked to the lead and
the call, and a note goes on the lead. Anything the model could not find, such
as the date, marks the order "needs review" for staff to call back.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from loguru import logger

from api.db import db_client
from api.enums import OrganizationConfigurationKey

ORDER_STATUSES = (
    "new",
    "confirmed",
    "preparing",
    "ready",
    "completed",
    "cancelled",
)
FULFILMENT_OPTIONS = ("pickup", "delivery")
PAYMENT_METHODS = ("cash", "upi", "card", "advance_upi")
PAYMENT_LABELS = {
    "cash": "cash",
    "upi": "UPI",
    "card": "card",
    "advance_upi": "UPI advance link",
}
DEFAULT_PREFIX = "ORD"
GEMINI_API = "https://generativelanguage.googleapis.com/v1beta/models"
EXTRACT_MODELS = ("gemini-3.5-flash-lite", "gemini-flash-lite-latest")
TRANSCRIPT_CHAR_LIMIT = 30000
CATALOG_ITEM_LIMIT = 200


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
async def get_settings(organization_id: int) -> dict[str, Any]:
    value = await db_client.get_configuration_value(
        organization_id, OrganizationConfigurationKey.ORDER_CAPTURE.value, {}
    )
    value = value if isinstance(value, dict) else {}
    ids = [int(i) for i in value.get("workflow_ids") or [] if str(i).isdigit()]
    prefix = re.sub(r"[^A-Z0-9]", "", str(value.get("prefix") or "").upper())[:8]
    return {"workflow_ids": ids, "prefix": prefix or DEFAULT_PREFIX}


async def save_settings(
    organization_id: int, workflow_ids: list[int], prefix: str | None = None
) -> dict[str, Any]:
    kept = []
    for workflow_id in dict.fromkeys(workflow_ids):
        workflow = await db_client.get_workflow(
            workflow_id, organization_id=organization_id
        )
        if workflow is None:
            raise ValueError(f"Agent {workflow_id} not found")
        kept.append(workflow_id)
    clean = re.sub(r"[^A-Z0-9]", "", (prefix or "").upper())[:8] or DEFAULT_PREFIX
    await db_client.upsert_configuration(
        organization_id,
        OrganizationConfigurationKey.ORDER_CAPTURE.value,
        {"workflow_ids": kept, "prefix": clean},
    )
    return {"workflow_ids": kept, "prefix": clean}


async def _timezone(organization_id: int) -> ZoneInfo:
    prefs = await db_client.get_configuration_value(
        organization_id, OrganizationConfigurationKey.ORGANIZATION_PREFERENCES.value, {}
    )
    try:
        return ZoneInfo((prefs or {}).get("timezone") or "Asia/Kolkata")
    except Exception:  # noqa: BLE001 - unknown zone name
        return ZoneInfo("Asia/Kolkata")


# ---------------------------------------------------------------------------
# Menu for prompts
# ---------------------------------------------------------------------------
def _price(value: float, currency: str) -> str:
    symbol = "₹" if currency == "INR" else f"{currency} "
    return (
        f"{symbol}{value:,.0f}"
        if float(value).is_integer()
        else f"{symbol}{value:,.2f}"
    )


def format_catalog(products: list[Any]) -> str:
    """One line per item the shop sells, for the agent's prompt."""
    lines = []
    for product in products[:CATALOG_ITEM_LIMIT]:
        if product.unit_price and product.unit_price > 0:
            price = f"{_price(product.unit_price, product.currency)} per {product.unit}"
        else:  # no fixed price: the shop quotes it (e.g. made-to-order cakes)
            price = "no fixed price, the team confirms it on a call"
        line = f"- {product.name}: {price}"
        if product.sku:
            line += f" [{product.sku}]"
        if (product.description or "").strip():
            line += f" ({product.description.strip()})"
        lines.append(line)
    return "\n".join(lines) or "No items are listed yet."


async def catalog_text(organization_id: int) -> str:
    products = await db_client.list_products(organization_id, include_inactive=False)
    return format_catalog(products)


async def caller_context(organization_id: int, caller_number: str | None) -> dict:
    """Prompt variables about a returning customer: their name and last order."""
    digits = re.sub(r"\D", "", caller_number or "")
    if len(digits) < 8:
        return {}
    contact = await db_client.find_crm_contact_by_phone(organization_id, digits)
    if contact is None:
        return {}
    context = {"customer_name": contact.name}
    orders = await db_client.list_orders(
        organization_id, contact_id=contact.id, limit=1
    )
    if orders:
        context["last_order"] = summarize_items(orders[0].items)
    return context


# ---------------------------------------------------------------------------
# Extraction
# ---------------------------------------------------------------------------
_EXTRACT_INSTRUCTIONS = """You read a phone call between a shop's AI agent and a customer and return the customer's order as JSON.

Today is {today} ({timezone}).

Return ONLY a JSON object with these keys:
- "has_order": true if the customer placed or confirmed an order (even with some details missing), false if they only asked questions, cancelled, or it was a wrong number.
- "customer_name": name the customer gave, or "".
- "items": list of {{"name": item name as on the menu if it matches, "quantity": number, "unit": "kg" | "piece" | "box" | etc, "details": specifics such as flavour, egg or eggless, shape, message to write, theme, "price": line price in rupees if the agent stated it, else null}}.
- "needed_at": when the customer needs it, as ISO 8601 local time "YYYY-MM-DDTHH:MM" (resolve words like "tomorrow evening" against today; evening = 18:00, morning = 10:00, afternoon = 14:00), or null if not said.
- "needed_text": the date and time in the customer's own words, or "".
- "fulfilment": "pickup" or "delivery".
- "address": delivery address, or "".
- "total": order total in rupees if the agent stated one, else null.
- "payment_method": "cash", "upi", "card", or "advance_upi" (an advance was asked for and will be paid by a UPI link); "" if not discussed.
- "notes": anything else staff must know (allergies, payment, special requests), short, in English.
- "missing": list of details still needed to make the order, e.g. ["date", "address", "flavour"], empty if complete.

List eggless as its own item "Eggless option" with quantity equal to the cake's kg, and a delivery charge as the item "Home Delivery", when they apply. Use the latest values if the customer changed their mind. Never invent details that were not said. Write values in English, except the cake message which stays exactly as the customer said it.

Menu:
{catalog}"""


def summarize_items(items: list[dict] | None) -> str:
    parts = []
    for item in items or []:
        quantity = item.get("quantity")
        unit = item.get("unit") or ""
        amount = (
            f"{quantity:g} {unit}".strip() if isinstance(quantity, (int, float)) else ""
        )
        text = " ".join(p for p in (amount, item.get("name") or "") if p)
        if item.get("details"):
            text += f" ({item['details']})"
        parts.append(text)
    return "; ".join(p for p in parts if p)


def _transcript(run: Any) -> str:
    conversation = (run.logs or {}).get("conversation") or []
    lines = []
    for message in conversation:
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")
        if isinstance(content, list):
            content = " ".join(
                part.get("text", "") for part in content if isinstance(part, dict)
            )
        if (
            role in ("user", "assistant")
            and isinstance(content, str)
            and content.strip()
        ):
            speaker = "Customer" if role == "user" else "Agent"
            lines.append(f"{speaker}: {content.strip()}")
    return "\n".join(lines)[-TRANSCRIPT_CHAR_LIMIT:]


def _parse_json(text: str) -> dict:
    text = (text or "").strip()
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        raise ValueError("Model did not return JSON")
    data = json.loads(match.group(0))
    if not isinstance(data, dict):
        raise ValueError("Model did not return an object")
    return data


async def _ask_model(organization_id: int, system_prompt: str, transcript: str) -> dict:
    from pipecat.processors.aggregators.llm_context import LLMContext

    from api.services.configuration.ai_model_configuration import (
        get_resolved_ai_model_configuration,
    )
    from api.services.pipecat.service_factory import create_llm_service

    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    llm_config = resolved.effective.llm
    if llm_config is None:
        raise RuntimeError("No LLM configured")
    api_key = getattr(llm_config, "api_key", None)
    if str(getattr(llm_config, "provider", "")).lower().endswith("google") and api_key:
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": transcript}]}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": 2000,
                "responseMimeType": "application/json",
                "thinkingConfig": {"thinkingLevel": "low"},
            },
        }
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(60.0, connect=5.0)
        ) as client:
            for model in EXTRACT_MODELS:
                try:
                    response = await client.post(
                        f"{GEMINI_API}/{model}:generateContent",
                        headers={"x-goog-api-key": api_key},
                        json=body,
                    )
                except httpx.HTTPError as exc:
                    logger.info(
                        f"Order extraction: {model} failed ({type(exc).__name__})"
                    )
                    continue
                if response.status_code != 200:
                    logger.info(
                        f"Order extraction: {model} returned {response.status_code}"
                    )
                    continue
                candidates = response.json().get("candidates") or []
                parts = (
                    (candidates[0].get("content") or {}).get("parts") or []
                    if candidates
                    else []
                )
                text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
                try:
                    return _parse_json(text)
                except ValueError:
                    continue
    llm = create_llm_service(
        resolved.effective, usage_context="order_capture", spoken_output=False
    )
    context = LLMContext()
    context.set_messages([{"role": "user", "content": transcript}])
    return _parse_json(
        await llm.run_inference(context, system_instruction=system_prompt)
    )


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        cleaned = re.sub(r"[^\d.]", "", value)
        try:
            return float(cleaned) if cleaned else None
        except ValueError:
            return None
    return None


def _payment(value: Any) -> str:
    text = re.sub(r"[^a-z]", "_", str(value or "").strip().lower())
    return text if text in PAYMENT_METHODS else ""


def normalize_order(data: dict, tz: ZoneInfo) -> dict[str, Any]:
    """Clean the model's JSON into order columns; flag what is missing."""
    items = []
    for raw in data.get("items") or []:
        if not isinstance(raw, dict) or not str(raw.get("name") or "").strip():
            continue
        items.append(
            {
                "name": str(raw["name"]).strip()[:200],
                "quantity": _number(raw.get("quantity")) or 1,
                "unit": str(raw.get("unit") or "").strip()[:30],
                "details": str(raw.get("details") or "").strip()[:1000],
                "price": _number(raw.get("price")),
            }
        )
    needed_at = None
    if data.get("needed_at"):
        try:
            parsed = datetime.fromisoformat(str(data["needed_at"]).replace("Z", ""))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=tz)
            needed_at = parsed.astimezone(UTC)
        except ValueError:
            needed_at = None
    fulfilment = str(data.get("fulfilment") or "pickup").lower()
    fulfilment = fulfilment if fulfilment in FULFILMENT_OPTIONS else "pickup"
    address = str(data.get("address") or "").strip()[:2000]
    missing = [str(m).strip() for m in data.get("missing") or [] if str(m).strip()]
    if not items:
        missing.insert(0, "items")
    if needed_at is None and "date" not in " ".join(missing).lower():
        missing.append("date and time")
    if fulfilment == "delivery" and not address and "address" not in missing:
        missing.append("address")
    total = _number(data.get("total"))
    if total is None:
        prices = [item["price"] for item in items]
        if prices and all(p is not None for p in prices):
            total = sum(prices)
    return {
        "customer_name": str(data.get("customer_name") or "").strip()[:200],
        "items": items,
        "needed_at": needed_at,
        "needed_text": str(data.get("needed_text") or "").strip()[:200],
        "fulfilment": fulfilment,
        "address": address,
        "total": total,
        "payment_method": _payment(data.get("payment_method")),
        "notes": str(data.get("notes") or "").strip()[:4000],
        "needs_review": bool(missing),
        "review_reason": ("Missing: " + ", ".join(dict.fromkeys(missing)))[:300]
        if missing
        else "",
    }


# ---------------------------------------------------------------------------
# Saving
# ---------------------------------------------------------------------------
async def _lead_for(organization_id: int, phone: str, name: str, owner_user_id):
    digits = re.sub(r"\D", "", phone or "")
    contact = (
        await db_client.find_crm_contact_by_phone(organization_id, digits)
        if len(digits) >= 8
        else None
    )
    if contact is not None:
        if name and contact.name in ("", "Caller", phone):
            contact = (
                await db_client.update_crm_contact(
                    contact.id, organization_id, name=name
                )
                or contact
            )
        return contact
    return await db_client.create_crm_contact(
        organization_id,
        owner_user_id,
        name=name or "Caller",
        phone=phone or None,
        stage="New",
        source="Phone order",
    )


def _note_line(order: Any, tz: ZoneInfo) -> str:
    when = (
        order.needed_at.astimezone(tz).strftime("%d %b %Y, %I:%M %p")
        if order.needed_at
        else (order.needed_text or "date not given")
    )
    text = f"Order {order.number}: {summarize_items(order.items) or 'items not clear'} — {order.fulfilment} {when}"
    if order.total is not None:
        text += f", total {_price(order.total, order.currency)}"
    if order.payment_method:
        text += (
            f", pay by {PAYMENT_LABELS.get(order.payment_method, order.payment_method)}"
        )
    return text + "."


async def capture_order_for_run(workflow_run_id: int) -> Any | None:
    """Make the order for a finished call, once. Returns the order or None."""
    run, organization_id = await db_client.get_workflow_run_with_context(
        workflow_run_id
    )
    if run is None or organization_id is None:
        return None
    settings = await get_settings(organization_id)
    if run.workflow_id not in settings["workflow_ids"]:
        return None
    existing = await db_client.get_order_for_run(workflow_run_id, organization_id)
    if existing is not None:
        return existing
    transcript = _transcript(run)
    if "Customer:" not in transcript:
        return None
    tz = await _timezone(organization_id)
    now = datetime.now(tz)
    prompt = _EXTRACT_INSTRUCTIONS.format(
        today=now.strftime("%A %d %B %Y, %H:%M"),
        timezone=str(tz),
        catalog=await catalog_text(organization_id),
    )
    try:
        data = await _ask_model(organization_id, prompt, transcript)
    except Exception as exc:  # noqa: BLE001 - keep the call for staff to review
        logger.warning(
            f"Run {workflow_run_id}: could not read the order ({type(exc).__name__})"
        )
        if transcript.count("Customer:") < 2:
            return None
        data = {"has_order": True, "missing": ["order details"]}
        failed = True
    else:
        failed = False
    if not data.get("has_order"):
        logger.info(f"Run {workflow_run_id}: no order on this call")
        return None
    values = normalize_order(data, tz)
    if failed:
        values["review_reason"] = (
            "The order could not be read automatically. Listen to the call."
        )
    context = run.initial_context or {}
    direction = context.get("direction") or ""
    phone = (
        context.get("caller_number")
        if direction == "inbound"
        else context.get("phone_number") or context.get("called_number")
    ) or ""
    workflow = await db_client.get_workflow(
        run.workflow_id, organization_id=organization_id
    )
    contact = await _lead_for(
        organization_id,
        phone,
        values["customer_name"],
        getattr(workflow, "user_id", None),
    )
    order = await db_client.create_order(
        organization_id,
        {
            **values,
            "customer_name": values["customer_name"] or contact.name,
            "customer_phone": phone or contact.phone,
            "contact_id": contact.id,
            "workflow_run_id": workflow_run_id,
            "workflow_id": run.workflow_id,
            "source": "phone",
            "status": "new",
        },
        prefix=settings["prefix"],
    )
    note = _note_line(order, tz)
    stamp = now.strftime("%d %b %Y")
    notes = (contact.notes or "").rstrip()
    await db_client.update_crm_contact(
        contact.id,
        organization_id,
        notes=(f"{notes}\n" if notes else "") + f"[{stamp}] {note}",
    )
    logger.info(f"Run {workflow_run_id}: saved order {order.number}")
    return order
