"use client";

import { AlertTriangle, Bot, Loader2, Phone, Plus, RefreshCw, Search, Settings2, ShoppingBag, Store, Truck } from "lucide-react";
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

    return (
        <PageLayout
            title="Orders"
            description="Orders your AI agent takes on calls appear here a few seconds after the call ends, linked to the customer's lead."
            actions={
                <div className="flex gap-2">
                    <Button variant="outline" className="border-border" onClick={() => setSettingsOpen(true)}><Settings2 className="mr-1 h-4 w-4" />Order agents</Button>
                    <Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" />New order</Button>
                </div>
            }
        >
            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            {settings && settings.workflow_ids.length === 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-foreground">
                    <span>No agent takes orders yet. Pick the agent that answers your shop&apos;s phone.</span>
                    <Button size="sm" variant="outline" className="border-border" onClick={() => setSettingsOpen(true)}>Choose agent</Button>
                </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Open orders</p>
                    <p className="mt-1 text-2xl font-semibold text-foreground">{openCount}</p>
                </div>
                <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Need a check</p>
                    <p className={cn("mt-1 text-2xl font-semibold", reviewCount ? "text-amber-400" : "text-foreground")}>{reviewCount}</p>
                </div>
                <div className="rounded-2xl border border-border bg-card p-4">
                    <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Taking orders</p>
                    <p className="mt-1 flex items-center gap-2 truncate text-sm font-medium text-foreground"><Bot className="h-4 w-4 shrink-0 text-primary" />{agentNames.length ? agentNames.join(", ") : "No agent chosen"}</p>
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
                    {DAYS.map((d) => (
                        <button key={d.id} type="button" aria-pressed={day === d.id} onClick={() => setDay(d.id)}
                            className={cn("rounded-lg px-3 py-1.5 text-sm transition", day === d.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                            {d.label}
                        </button>
                    ))}
                </div>
                <Select value={status} onValueChange={(value) => setStatus(value as OrderStatus | "all")}>
                    <SelectTrigger className={cn(FIELD, "w-40")} aria-label="Status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Any status</SelectItem>
                        {ORDER_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                    </SelectContent>
                </Select>
                <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order no., name or phone" className={cn(FIELD, "pl-9")} />
                </div>
                <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            ) : orders.length === 0 ? (
                <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 py-20 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-primary"><ShoppingBag className="h-7 w-7" /></span>
                    <p className="mt-4 font-semibold text-foreground">No orders {day === "all" && status === "all" && !search ? "yet" : "match these filters"}</p>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">Call your shop number and order something: the AI agent writes it down here.</p>
                </div>
            ) : (
                <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                    <table className="w-full min-w-[860px] text-sm">
                        <thead>
                            <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                                <th className="px-4 py-3 font-semibold">Order</th>
                                <th className="px-4 py-3 font-semibold">Customer</th>
                                <th className="px-4 py-3 font-semibold">Items</th>
                                <th className="px-4 py-3 font-semibold">Needed</th>
                                <th className="px-4 py-3 text-right font-semibold">Total</th>
                                <th className="px-4 py-3 font-semibold">Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {orders.map((order) => (
                                <tr key={order.id} className="cursor-pointer border-b border-border/60 align-top last:border-0 hover:bg-raised/50" onClick={() => setEditing(order)}>
                                    <td className="px-4 py-3">
                                        <p className="font-medium text-foreground">{order.number}</p>
                                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                            {order.source === "phone" ? <><Phone className="h-3 w-3" />AI call</> : "Added by hand"}
                                        </p>
                                        {order.needs_review && (
                                            <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-400" title={order.review_reason}>
                                                <AlertTriangle className="h-3 w-3" />Check
                                            </span>
                                        )}
                                    </td>
                                    <td className="px-4 py-3">
                                        <p className="font-medium text-foreground">{order.customer_name || "—"}</p>
                                        <p className="text-xs text-muted-foreground">{order.customer_phone || ""}</p>
                                    </td>
                                    <td className="max-w-xs px-4 py-3 text-secondary-foreground"><p className="line-clamp-3">{summarizeItems(order.items) || "—"}</p></td>
                                    <td className="px-4 py-3">
                                        <p className={cn("text-foreground", !order.needed_at && "text-muted-foreground")}>{formatNeeded(order)}</p>
                                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                            {order.fulfilment === "delivery" ? <><Truck className="h-3 w-3" />Delivery</> : <><Store className="h-3 w-3" />Pickup</>}
                                        </p>
                                    </td>
                                    <td className="px-4 py-3 text-right">
                                        <p className="font-medium text-foreground">{order.total !== null ? formatMoney(order.total, order.currency) : "—"}</p>
                                        {order.payment_method && <p className="text-xs text-muted-foreground">{PAYMENT_LABELS[order.payment_method]}</p>}
                                    </td>
                                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                                        <Select value={order.status} onValueChange={(value) => void changeStatus(order, value as OrderStatus)}>
                                            <SelectTrigger aria-label={`Status of ${order.number}`} className={cn("h-8 w-36 rounded-full border text-xs font-medium", statusInfo(order.status).className)}><SelectValue /></SelectTrigger>
                                            <SelectContent>{ORDER_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                                        </Select>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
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
                                    <label key={agent.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm text-foreground">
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
