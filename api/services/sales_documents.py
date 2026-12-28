"""Totals, numbering and status rules for quotes and invoices."""

from typing import Any

QUOTE_STATUSES = ("draft", "sent", "accepted", "rejected", "expired")
INVOICE_STATUSES = ("draft", "sent", "partially_paid", "paid", "overdue", "void")
PREFIX = {"quote": "Q", "invoice": "INV"}


def statuses_for(kind: str) -> tuple[str, ...]:
    return QUOTE_STATUSES if kind == "quote" else INVOICE_STATUSES


def _money(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return number if number == number and abs(number) < 1e12 else 0.0


def compute_totals(items: list[dict[str, Any]], discount: float = 0) -> dict[str, Any]:
    """Normalize line items and return them with subtotal, tax and total."""
    clean: list[dict[str, Any]] = []
    subtotal = 0.0
    tax_total = 0.0
    for raw in items:
        quantity = max(0.0, _money(raw.get("quantity", 1)))
        unit_price = max(0.0, _money(raw.get("unit_price", 0)))
        tax_rate = min(100.0, max(0.0, _money(raw.get("tax_rate", 0))))
        line = round(quantity * unit_price, 2)
        tax = round(line * tax_rate / 100, 2)
        subtotal += line
        tax_total += tax
        clean.append(
            {
                "product_id": raw.get("product_id"),
                "description": str(raw.get("description") or "")[:500],
                "quantity": quantity,
                "unit_price": unit_price,
                "tax_rate": tax_rate,
                "amount": line,
            }
        )
    discount = min(max(0.0, _money(discount)), round(subtotal, 2))
    total = round(subtotal - discount + tax_total, 2)
    return {
        "items": clean,
        "subtotal": round(subtotal, 2),
        "discount": round(discount, 2),
        "tax_total": round(tax_total, 2),
        "total": total,
    }


def payment_status(total: float, amount_paid: float, current: str) -> str:
    if current == "void":
        return current
    if amount_paid >= total > 0:
        return "paid"
    if amount_paid > 0:
        return "partially_paid"
    return current if current != "paid" else "sent"


def format_number(kind: str, sequence: int) -> str:
    return f"{PREFIX[kind]}-{sequence:04d}"
