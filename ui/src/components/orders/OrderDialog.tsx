"use client";

import { AlertTriangle, ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type Order, ORDER_STATUSES, type OrderInput, type OrderItem, PAYMENT_LABELS, type PaymentMethod } from "@/lib/ordersApi";

const FIELD = "h-10 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const EMPTY_ITEM: OrderItem = { name: "", quantity: 1, unit: "kg", details: "", price: null };

/** ISO time -> value for <input type="datetime-local"> in the browser's zone. */
function toLocalInput(value: string | null): string {
    if (!value) return "";
    const date = new Date(value);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toForm(order: Order | null): OrderInput {
    if (!order) {
        return { customer_name: "", customer_phone: "", items: [{ ...EMPTY_ITEM }], needed_at: null, needed_text: "", fulfilment: "pickup", address: "", total: null, payment_method: "", notes: "", status: "new" };
    }
    return {
        customer_name: order.customer_name,
        customer_phone: order.customer_phone ?? "",
        items: order.items.length ? order.items.map((item) => ({ ...EMPTY_ITEM, ...item })) : [{ ...EMPTY_ITEM }],
        needed_at: toLocalInput(order.needed_at) || null,
        needed_text: order.needed_text,
        fulfilment: order.fulfilment,
        address: order.address,
        total: order.total,
        payment_method: order.payment_method ?? "",
        notes: order.notes,
        status: order.status,
    };
}

export function OrderDialog({ open, order, onClose, onSave }: {
    open: boolean;
    order: Order | null;
    onClose: () => void;
    onSave: (body: OrderInput & { clear_needed_at?: boolean; needs_review?: boolean }) => Promise<void>;
}) {
    const [form, setForm] = useState<OrderInput>(toForm(order));
    const [saving, setSaving] = useState(false);

    useEffect(() => { if (open) setForm(toForm(order)); }, [open, order]);

    const setItem = (index: number, patch: Partial<OrderItem>) =>
        setForm({ ...form, items: form.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });

    const itemsTotal = form.items.every((item) => item.price !== null && item.price !== undefined && item.name.trim())
        ? form.items.reduce((sum, item) => sum + (item.price ?? 0), 0)
        : null;

    const save = async (markReviewed = false) => {
        setSaving(true);
        try {
            const items = form.items.filter((item) => item.name.trim()).map((item) => ({ ...item, name: item.name.trim(), quantity: Number(item.quantity) || 1 }));
            await onSave({
                ...form,
                items,
                customer_phone: form.customer_phone?.trim() || null,
                needed_at: form.needed_at ? new Date(form.needed_at).toISOString() : null,
                ...(order && !form.needed_at ? { clear_needed_at: true } : {}),
                ...(markReviewed ? { needs_review: false } : {}),
            });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{order ? `Order ${order.number}` : "New order"}</DialogTitle>
                    <DialogDescription>
                        {order?.source === "phone" ? "Taken by the AI agent on a call. Check the details and fix anything it misheard." : "Add an order taken in the shop or by phone."}
                    </DialogDescription>
                </DialogHeader>

                {order?.needs_review && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                        <span>{order.review_reason || "This order needs a check."} Call the customer to confirm, then save it as reviewed.</span>
                    </div>
                )}
                {order?.workflow_run_id && order.workflow_id && (
                    <Link href={`/workflow/${order.workflow_id}/run/${order.workflow_run_id}`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline" target="_blank">
                        Listen to the call and read the transcript <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="o-name">Customer name</Label>
                        <Input id="o-name" className={FIELD} value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="o-phone">Phone</Label>
                        <Input id="o-phone" className={FIELD} value={form.customer_phone ?? ""} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
                    </div>
                </div>

                <div className="space-y-2">
                    <Label>Items</Label>
                    <div className="space-y-2">
                        {form.items.map((item, index) => (
                            <div key={index} className="grid grid-cols-12 gap-2 rounded-lg border border-border bg-raised/40 p-2">
                                <Input aria-label="Item" className={`${FIELD} col-span-12 sm:col-span-5`} placeholder="Item, e.g. Chocolate Truffle Cake" value={item.name} onChange={(e) => setItem(index, { name: e.target.value })} />
                                <Input aria-label="Quantity" type="number" min={0} step="0.5" className={`${FIELD} col-span-3 sm:col-span-2`} value={item.quantity} onChange={(e) => setItem(index, { quantity: Number(e.target.value) })} />
                                <Input aria-label="Unit" className={`${FIELD} col-span-3 sm:col-span-2`} placeholder="kg" value={item.unit} onChange={(e) => setItem(index, { unit: e.target.value })} />
                                <Input aria-label="Price" type="number" min={0} className={`${FIELD} col-span-4 sm:col-span-2`} placeholder="₹" value={item.price ?? ""} onChange={(e) => setItem(index, { price: e.target.value === "" ? null : Number(e.target.value) })} />
                                <Button type="button" variant="ghost" size="icon" aria-label="Remove item" className="col-span-2 h-10 w-full text-muted-foreground hover:text-destructive sm:col-span-1" onClick={() => setForm({ ...form, items: form.items.length > 1 ? form.items.filter((_, i) => i !== index) : [{ ...EMPTY_ITEM }] })}>
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                                <Input aria-label="Details" className={`${FIELD} col-span-12`} placeholder="Details: flavour, eggless, shape, message on the cake…" value={item.details} onChange={(e) => setItem(index, { details: e.target.value })} />
                            </div>
                        ))}
                    </div>
                    <Button type="button" variant="outline" size="sm" className="border-border" onClick={() => setForm({ ...form, items: [...form.items, { ...EMPTY_ITEM, unit: "piece" }] })}>
                        <Plus className="mr-1 h-3.5 w-3.5" />Add item
                    </Button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="o-when">Needed on</Label>
                        <Input id="o-when" type="datetime-local" className={FIELD} value={form.needed_at ?? ""} onChange={(e) => setForm({ ...form, needed_at: e.target.value || null })} />
                        {form.needed_text && <p className="text-xs text-muted-foreground">Customer said: “{form.needed_text}”</p>}
                    </div>
                    <div className="space-y-2">
                        <Label>Pickup or delivery</Label>
                        <Select value={form.fulfilment} onValueChange={(value) => setForm({ ...form, fulfilment: value as OrderInput["fulfilment"] })}>
                            <SelectTrigger className={FIELD}><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="pickup">Pickup from shop</SelectItem>
                                <SelectItem value="delivery">Delivery</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    {form.fulfilment === "delivery" && (
                        <div className="space-y-2 sm:col-span-2">
                            <Label htmlFor="o-address">Delivery address</Label>
                            <Textarea id="o-address" rows={2} className="border-border bg-raised text-foreground" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                        </div>
                    )}
                    <div className="space-y-2">
                        <Label htmlFor="o-total">Total (₹)</Label>
                        <Input id="o-total" type="number" min={0} className={FIELD} value={form.total ?? ""} placeholder={itemsTotal !== null ? String(itemsTotal) : ""} onChange={(e) => setForm({ ...form, total: e.target.value === "" ? null : Number(e.target.value) })} />
                        {itemsTotal !== null && form.total !== itemsTotal && (
                            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setForm({ ...form, total: itemsTotal })}>Use item total ₹{itemsTotal}</button>
                        )}
                    </div>
                    <div className="space-y-2">
                        <Label>Payment</Label>
                        <Select value={form.payment_method || "none"} onValueChange={(value) => setForm({ ...form, payment_method: (value === "none" ? "" : value) as PaymentMethod })}>
                            <SelectTrigger className={FIELD}><SelectValue /></SelectTrigger>
                            <SelectContent>
                                {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((id) => <SelectItem key={id || "none"} value={id || "none"}>{PAYMENT_LABELS[id]}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-2">
                        <Label>Status</Label>
                        <Select value={form.status} onValueChange={(value) => setForm({ ...form, status: value as OrderInput["status"] })}>
                            <SelectTrigger className={FIELD}><SelectValue /></SelectTrigger>
                            <SelectContent>{ORDER_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor="o-notes">Notes for the kitchen</Label>
                        <Textarea id="o-notes" rows={2} className="border-border bg-raised text-foreground" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Allergies, payment, special requests…" />
                    </div>
                </div>

                <DialogFooter className="gap-2">
                    <Button variant="outline" className="border-border" onClick={onClose}>Cancel</Button>
                    {order?.needs_review && (
                        <Button variant="outline" className="border-border" disabled={saving} onClick={() => void save(true)}>Save as reviewed</Button>
                    )}
                    <Button disabled={saving || !form.items.some((item) => item.name.trim())} onClick={() => void save()}>
                        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save order
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
