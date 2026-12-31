import { request } from "@/lib/businessApi";

export type OrderStatus = "new" | "confirmed" | "preparing" | "ready" | "completed" | "cancelled";
export type Fulfilment = "pickup" | "delivery";
export type PaymentMethod = "" | "cash" | "upi" | "card" | "advance_upi";

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
    "": "Not decided",
    cash: "Cash",
    upi: "UPI",
    card: "Card",
    advance_upi: "Advance by UPI link",
};

export type OrderItem = {
    name: string;
    quantity: number;
    unit: string;
    details: string;
    price: number | null;
};

export type Order = {
    id: number;
    number: string;
    status: OrderStatus;
    source: string;
    contact_id: number | null;
    workflow_run_id: number | null;
    workflow_id: number | null;
    customer_name: string;
    customer_phone: string | null;
    items: OrderItem[];
    needed_at: string | null;
    needed_text: string;
    fulfilment: Fulfilment;
    address: string;
    total: number | null;
    currency: string;
    payment_method: PaymentMethod;
    notes: string;
    needs_review: boolean;
    review_reason: string;
    created_at: string | null;
    updated_at: string | null;
};

export type OrderInput = {
    customer_name: string;
    customer_phone: string | null;
    items: OrderItem[];
    needed_at: string | null;
    needed_text: string;
    fulfilment: Fulfilment;
    address: string;
    total: number | null;
    payment_method: PaymentMethod;
    notes: string;
    status: OrderStatus;
};

export type OrderSettings = { workflow_ids: number[]; prefix: string };
export type OrderDay = "today" | "tomorrow" | "upcoming";

export const ORDER_STATUSES: { id: OrderStatus; label: string; className: string; dot: string }[] = [
    { id: "new", label: "New", className: "border-primary/40 bg-primary/10 text-brand", dot: "bg-primary" },
    { id: "confirmed", label: "Confirmed", className: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400", dot: "bg-sky-400" },
    { id: "preparing", label: "Preparing", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400", dot: "bg-amber-400" },
    { id: "ready", label: "Ready", className: "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-400", dot: "bg-violet-400" },
    { id: "completed", label: "Completed", className: "border-success/30 bg-success/10 text-success", dot: "bg-success" },
    { id: "cancelled", label: "Cancelled", className: "border-border bg-raised text-muted-foreground", dot: "bg-muted-foreground/60" },
];

export function statusInfo(status: string) {
    return ORDER_STATUSES.find((s) => s.id === status) ?? ORDER_STATUSES[0];
}

function compact(query: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

export const ordersApi = {
    list: (query: { status?: OrderStatus; contact_id?: number; search?: string; day?: OrderDay } = {}) =>
        request<Order[]>("get", "/api/v1/orders", "Could not load orders.", { query: compact(query) }),
    create: (body: OrderInput) => request<Order>("post", "/api/v1/orders", "Could not save the order.", { body }),
    update: (id: number, body: Partial<OrderInput> & { clear_needed_at?: boolean; needs_review?: boolean }) =>
        request<Order>("patch", `/api/v1/orders/${id}`, "Could not save the order.", { body }),
    remove: (id: number) => request<void>("delete", `/api/v1/orders/${id}`, "Could not delete the order."),
    settings: () => request<OrderSettings>("get", "/api/v1/orders/settings", "Could not load order settings."),
    saveSettings: (body: OrderSettings) => request<OrderSettings>("put", "/api/v1/orders/settings", "Could not save order settings.", { body }),
};

export function summarizeItems(items: OrderItem[]): string {
    return items
        .map((item) => {
            const amount = item.quantity ? `${item.quantity} ${item.unit}`.trim() : "";
            return [amount, item.name].filter(Boolean).join(" ") + (item.details ? ` (${item.details})` : "");
        })
        .join("; ");
}

export function formatNeeded(order: Pick<Order, "needed_at" | "needed_text">): string {
    if (order.needed_at) {
        return new Date(order.needed_at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    }
    return order.needed_text || "Date not given";
}
