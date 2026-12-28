"use client";

import { AlertTriangle, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { formatMoney } from "@/lib/businessApi";
import { formatNeeded, type Order, ordersApi, PAYMENT_LABELS, statusInfo, summarizeItems } from "@/lib/ordersApi";
import { cn } from "@/lib/utils";

/** A lead's orders, newest first, for the lead drawer. */
export function LeadOrders({ contactId }: { contactId: number }) {
    const [orders, setOrders] = useState<Order[] | null>(null);

    useEffect(() => {
        let live = true;
        setOrders(null);
        ordersApi.list({ contact_id: contactId }).then((rows) => { if (live) setOrders(rows); }).catch(() => { if (live) setOrders([]); });
        return () => { live = false; };
    }, [contactId]);

    return (
        <section className="space-y-2">
            <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Orders</h4>
                <Link href="/orders" className="text-xs text-primary hover:underline">All orders</Link>
            </div>
            {orders === null ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
            ) : orders.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><ShoppingBag className="h-4 w-4" />No orders yet.</p>
            ) : (
                <ul className="space-y-2">
                    {orders.map((order) => (
                        <li key={order.id} className="rounded-lg border border-border bg-raised/40 p-3 text-sm">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-foreground">{order.number}</span>
                                <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium", statusInfo(order.status).className)}>{statusInfo(order.status).label}</span>
                            </div>
                            <p className="mt-1 text-secondary-foreground">{summarizeItems(order.items) || "Items not clear"}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                {formatNeeded(order)} · {order.fulfilment === "delivery" ? "Delivery" : "Pickup"}
                                {order.total !== null ? ` · ${formatMoney(order.total, order.currency)}` : ""}
                                {order.payment_method ? ` · ${PAYMENT_LABELS[order.payment_method]}` : ""}
                            </p>
                            {order.needs_review && <p className="mt-1 flex items-center gap-1 text-xs text-amber-400"><AlertTriangle className="h-3 w-3" />{order.review_reason || "Needs a check"}</p>}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
