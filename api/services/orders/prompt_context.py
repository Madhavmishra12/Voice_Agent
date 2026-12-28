"""Prompt variables for order-taking agents."""

from api.services.orders.capture import caller_context, catalog_text, get_settings


async def order_prompt_context(
    organization_id: int | None, workflow_id: int, call_context: dict
) -> dict:
    """``catalog`` and, for a known caller, ``customer_name``/``last_order``."""
    if organization_id is None:
        return {}
    settings = await get_settings(organization_id)
    if workflow_id not in settings["workflow_ids"]:
        return {}
    context = {"catalog": await catalog_text(organization_id)}
    if call_context.get("direction") == "inbound":
        phone = call_context.get("caller_number")
    else:
        phone = call_context.get("phone_number") or call_context.get("called_number")
    context.update(await caller_context(organization_id, phone))
    return context
