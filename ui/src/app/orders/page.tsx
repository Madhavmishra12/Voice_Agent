"use client";

import { AlertTriangle, Loader2, Phone, Plus, RefreshCw, Search, Settings2, Store, Truck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { getWorkflowsSummaryApiV1WorkflowSummaryGet } from "@/client/sdk.gen";
import { PageLayout } from "@/components/layout/PageLayout";
import { OrderDialog } from "@/components/orders/OrderDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/businessApi";
import { formatNeeded, type Order, ORDER_STATUSES, type OrderDay, type OrderInput, ordersApi, type OrderSettings, type OrderStatus, PAYMENT_LABELS, statusInfo, summarizeItems } from "@/lib/ordersApi";
import { cn } from "@/lib/utils";

const FIELD = "h-10 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const DAYS: { id: OrderDay | "all"; label: string }[] = [
    { id: "all", label: "All orders" },
    { id: "today", label: "Due today" },
    { id: "tomorrow", label: "Due tomorrow" },
    { id: "upcoming", label: "Upcoming" },
];

export default function OrdersPage() {
    const { user, loading: authLoading } = useAuth();
    const [orders, setOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [day, setDay] = useState<OrderDay | "all">("all");
    const [status, setStatus] = useState<OrderStatus | "all">("all");
    const [search, setSearch] = useState("");
    const [editing, setEditing] = useState<Order | null>(null);
    const [creating, setCreating] = useState(false);
    const [settings, setSettings] = useState<OrderSettings | null>(null);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [agents, setAgents] = useState<{ id: number; name: string }[]>([]);
    const [onlyReview, setOnlyReview] = useState(false);

    const load = useCallback(async () => {
        setError(null);
        try {
            setOrders(await ordersApi.list({ day: day === "all" ? undefined : day, status: status === "all" ? undefined : status, search: search.trim() || undefined }));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load orders.");
        } finally {
            setLoading(false);
        }
    }, [day, status, search]);

    useEffect(() => {
        if (authLoading || !user) return;
        const timer = setTimeout(() => void load(), search ? 300 : 0);
        return () => clearTimeout(timer);
    }, [authLoading, user, load, search]);

    // New phone orders arrive a few seconds after a call ends.
    useEffect(() => {
        if (authLoading || !user) return;
        const timer = setInterval(() => void load(), 20000);
        return () => clearInterval(timer);
    }, [authLoading, user, load]);

    useEffect(() => {
        if (authLoading || !user) return;
        void (async () => {
            try {
                setSettings(await ordersApi.settings());
                const response = await getWorkflowsSummaryApiV1WorkflowSummaryGet({ query: { status: "active" } });
                setAgents((response.data ?? []).map((w: { id: number; name: string }) => ({ id: w.id, name: w.name })));
            } catch {
                /* settings are optional on this page */
            }
        })();
    }, [authLoading, user]);

    const saveOrder = async (body: OrderInput & { clear_needed_at?: boolean; needs_review?: boolean }) => {
        try {
            if (editing) {
                await ordersApi.update(editing.id, body);
                toast.success(`Order ${editing.number} saved`);
            } else {
                const order = await ordersApi.create(body);
                toast.success(`Order ${order.number} added`);
            }
            setEditing(null);
            setCreating(false);
            await load();
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not save the order.");
        }
    };

    const changeStatus = async (order: Order, next: OrderStatus) => {
        setOrders((current) => current.map((o) => (o.id === order.id ? { ...o, status: next } : o)));
        try {
            await ordersApi.update(order.id, { status: next });
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not change the status.");
            await load();
        }
    };

    const saveSettings = async () => {
        if (!settings) return;
        try {
            setSettings(await ordersApi.saveSettings(settings));
            setSettingsOpen(false);
            toast.success("Order settings saved");
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not save order settings.");
        }
    };

    const reviewCount = orders.filter((o) => o.needs_review && o.status !== "cancelled").length;
    const openCount = orders.filter((o) => !["completed", "cancelled"].includes(o.status)).length;
    const agentNames = agents.filter((a) => settings?.workflow_ids.includes(a.id)).map((a) => a.name);
    const shown = onlyReview ? orders.filter((o) => o.needs_review && o.status !== "cancelled") : orders;
    const filtered = day !== "all" || status !== "all" || Boolean(search) || onlyReview;

    return (
        <PageLayout
            title="Orders"
            description={agentNames.length
                ? <>Taken on calls by <span className="text-foreground">{agentNames.join(", ")}</span>. New orders show up a few seconds after the call ends.</>
                : "Orders your AI agent takes on calls show up here a few seconds after the call ends."}
            actions={
                <div className="flex gap-2">
                    <Button variant="ghost" onClick={() => setSettingsOpen(true)}><Settings2 className="h-4 w-4" />Order agents</Button>
                    <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New order</Button>
                </div>
            }
        >
            {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            {settings && settings.workflow_ids.length === 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
                    <span>No agent takes orders yet. Pick the agent that answers your shop&apos;s phone.</span>
                    <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>Choose agent</Button>
                </div>
            )}

            <div className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border">
                    <nav aria-label="Orders by day" className="-mb-px flex gap-5">
                        {DAYS.map((d) => (
                            <button key={d.id} type="button" aria-pressed={day === d.id} onClick={() => setDay(d.id)}
                                className={cn("border-b-2 pb-2.5 text-sm transition-colors",
                                    day === d.id ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                                {d.label}
                            </button>
                        ))}
                    </nav>
                    <p className="pb-2.5 text-sm text-muted-foreground">
                        <span className="font-medium tabular-nums text-foreground">{openCount}</span> open
                        {reviewCount > 0 && (
                            <>
                                <span className="mx-2 text-border">|</span>
                                <button type="button" aria-pressed={onlyReview} onClick={() => setOnlyReview((v) => !v)}
                                    className={cn("inline-flex items-center gap-1 text-warning underline-offset-4 hover:underline", onlyReview && "underline")}>
                                    <AlertTriangle className="h-3.5 w-3.5" /><span className="tabular-nums">{reviewCount}</span> need a check
                                </button>
                            </>
                        )}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search order no., name or phone" className={cn(FIELD, "pl-9")} />
                    </div>
                    <Select value={status} onValueChange={(value) => setStatus(value as OrderStatus | "all")}>
                        <SelectTrigger className={cn(FIELD, "w-40")} aria-label="Status"><SelectValue /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value="all">Any status</SelectItem>
                            {ORDER_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <Button variant="ghost" size="icon" aria-label="Refresh" className="ml-auto" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
                </div>
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading orders…</div>
            ) : shown.length === 0 ? (
                <div className="rounded-md border border-dashed border-border px-6 py-16 text-center">
                    <p className="font-medium text-foreground">{filtered ? "No orders match these filters" : "No orders yet"}</p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                        {filtered ? "Try another day or status, or clear the search." : "Call your shop number and order something: the AI agent writes it down here."}
                    </p>
                </div>
            ) : (
                <>
                {/* Phones: one card per order; the table needs a wide screen. */}
                <ul className="divide-y divide-border/70 rounded-md border border-border md:hidden">
                    {shown.map((order) => {
                        const review = order.needs_review && order.status !== "cancelled";
                        return (
                            <li key={order.id} className={cn("border-l-2", review ? "border-l-warning" : "border-l-transparent", order.status === "cancelled" && "opacity-60")}>
                                <button type="button" className="w-full px-4 pt-3 text-left" onClick={() => setEditing(order)}>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <p className="truncate font-medium text-foreground">{order.customer_name || "Unknown caller"}</p>
                                        <p className="shrink-0 font-medium tabular-nums text-foreground">{order.total !== null ? formatMoney(order.total, order.currency) : "—"}</p>
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-sm text-secondary-foreground">{summarizeItems(order.items) || "—"}</p>
                                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                        <span className="font-mono">{order.number}</span>
                                        <span>{formatNeeded(order)}</span>
                                        <span className="flex items-center gap-1">{order.fulfilment === "delivery" ? <><Truck className="h-3 w-3" />Delivery</> : <><Store className="h-3 w-3" />Pickup</>}</span>
                                    </p>
                                    {review && (
                                        <p className="mt-1 flex items-center gap-1 text-xs font-medium text-warning"><AlertTriangle className="h-3 w-3 shrink-0" />Needs a check</p>
                                    )}
                                </button>
                                <div className="px-2 pb-2 pt-1">
                                    <Select value={order.status} onValueChange={(value) => void changeStatus(order, value as OrderStatus)}>
                                        <SelectTrigger aria-label={`Status of ${order.number}`} className="h-8 w-36 border-transparent bg-transparent px-2 text-sm shadow-none dark:bg-transparent">
                                            <span className="flex items-center gap-2">
                                                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", statusInfo(order.status).dot)} />
                                                <SelectValue />
                                            </span>
                                        </SelectTrigger>
                                        <SelectContent>{ORDER_STATUSES.map((st) => <SelectItem key={st.id} value={st.id}>{st.label}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                            </li>
                        );
                    })}
                </ul>

                <div className="hidden overflow-x-auto rounded-md border border-border md:block">
                    <table className="w-full min-w-[880px] text-sm">
                        <thead className="bg-card">
                            <tr className="border-b border-border text-left text-xs text-muted-foreground">
                                <th className="w-36 px-4 py-2.5 font-medium">Order</th>
                                <th className="px-4 py-2.5 font-medium">Customer</th>
                                <th className="px-4 py-2.5 font-medium">Items</th>
                                <th className="px-4 py-2.5 font-medium">Needed</th>
                                <th className="px-4 py-2.5 text-right font-medium">Total</th>
                                <th className="w-40 px-4 py-2.5 font-medium">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                            {shown.map((order) => {
                                const review = order.needs_review && order.status !== "cancelled";
                                return (
                                    <tr key={order.id}
                                        className={cn("cursor-pointer align-top transition-colors hover:bg-raised/60", order.status === "cancelled" && "opacity-60")}
                                        onClick={() => setEditing(order)}>
                                        <td className={cn("border-l-2 px-4 py-3", review ? "border-l-warning" : "border-l-transparent")}>
                                            <p className="font-mono text-[13px] font-medium text-foreground">{order.number}</p>
                                            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                                {order.source === "phone" ? <><Phone className="h-3 w-3" />AI call</> : "Added by hand"}
                                            </p>
                                            {review && (
                                                <p className="mt-1 flex items-center gap-1 whitespace-nowrap text-xs font-medium text-warning" title={order.review_reason}>
                                                    <AlertTriangle className="h-3 w-3 shrink-0" />Needs a check
                                                </p>
                                            )}
                                        </td>
                                        <td className="px-4 py-3">
                                            <p className="font-medium text-foreground">{order.customer_name || "Unknown caller"}</p>
                                            <p className="font-mono text-xs tabular-nums text-muted-foreground">{order.customer_phone || ""}</p>
                                        </td>
                                        <td className="max-w-sm px-4 py-3 text-secondary-foreground"><p className="line-clamp-2 leading-relaxed">{summarizeItems(order.items) || "—"}</p></td>
                                        <td className="whitespace-nowrap px-4 py-3">
                                            <p className={cn("text-foreground", !order.needed_at && "text-muted-foreground")}>{formatNeeded(order)}</p>
                                            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                                {order.fulfilment === "delivery" ? <><Truck className="h-3 w-3" />Delivery</> : <><Store className="h-3 w-3" />Pickup</>}
                                            </p>
                                        </td>
                                        <td className="whitespace-nowrap px-4 py-3 text-right">
                                            <p className="font-medium tabular-nums text-foreground">{order.total !== null ? formatMoney(order.total, order.currency) : "—"}</p>
                                            {order.payment_method && <p className="text-xs text-muted-foreground">{PAYMENT_LABELS[order.payment_method]}</p>}
                                        </td>
                                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                                            <Select value={order.status} onValueChange={(value) => void changeStatus(order, value as OrderStatus)}>
                                                <SelectTrigger aria-label={`Status of ${order.number}`} className="h-8 w-36 border-transparent bg-transparent px-2 text-sm shadow-none hover:border-border dark:bg-transparent">
                                                    <span className="flex items-center gap-2">
                                                        <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", statusInfo(order.status).dot)} />
                                                        <SelectValue />
                                                    </span>
                                                </SelectTrigger>
                                                <SelectContent>{ORDER_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                                            </Select>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                </>
            )}

            <OrderDialog open={creating || editing !== null} order={editing} onClose={() => { setEditing(null); setCreating(false); }} onSave={saveOrder} />

            <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogContent className="border-border bg-card sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Order agents</DialogTitle>
                        <DialogDescription>Calls answered by these agents become orders. They also read your Menu during every call, so they quote today&apos;s prices.</DialogDescription>
                    </DialogHeader>
                    {settings && (
                        <div className="space-y-4">
                            <div className="max-h-60 space-y-2 overflow-y-auto">
                                {agents.length === 0 && <p className="text-sm text-muted-foreground">No agents yet.</p>}
                                {agents.map((agent) => (
                                    <label key={agent.id} className="flex items-center gap-3 rounded-md border border-border px-3 py-2 text-sm text-foreground">
                                        <Checkbox checked={settings.workflow_ids.includes(agent.id)} onCheckedChange={(checked) => setSettings({ ...settings, workflow_ids: checked ? [...settings.workflow_ids, agent.id] : settings.workflow_ids.filter((id) => id !== agent.id) })} />
                                        {agent.name}
                                    </label>
                                ))}
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="o-prefix">Order number prefix</Label>
                                <Input id="o-prefix" maxLength={8} className={FIELD} value={settings.prefix} onChange={(e) => setSettings({ ...settings, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
                                <p className="text-xs text-muted-foreground">Orders are numbered {settings.prefix || "ORD"}-0001, {settings.prefix || "ORD"}-0002…</p>
                            </div>
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setSettingsOpen(false)}>Cancel</Button>
                        <Button onClick={() => void saveSettings()}>Save</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </PageLayout>
    );
}
