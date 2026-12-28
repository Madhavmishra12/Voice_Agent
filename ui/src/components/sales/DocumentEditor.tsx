"use client";

import { ArrowLeft, Banknote, FileOutput, Loader2, Plus, Printer, Save, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet } from "@/client/sdk.gen";
import { crmApi,type CRMContact } from "@/components/crm/crmApi";
import { DocumentStatusBadge, statusLabel } from "@/components/sales/DocumentStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import {
    type DocumentInput,
    type DocumentKind,
    formatMoney,
    INVOICE_STATUSES,
    type LineItem,
    type Product,
    productsApi,
    QUOTE_STATUSES,
    salesApi,
    type SalesDocument,
} from "@/lib/businessApi";

const FIELD = "h-11 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const SELECT = "h-11 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground";
const EMPTY_LINE: LineItem = { product_id: null, description: "", quantity: 1, unit_price: 0, tax_rate: 0 };

function toDateInput(value: string | null) {
    return value ? value.slice(0, 10) : "";
}

function addDays(days: number) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
}

function lineTotals(items: LineItem[], discount: number) {
    let subtotal = 0;
    let tax = 0;
    for (const item of items) {
        const amount = Math.max(0, item.quantity) * Math.max(0, item.unit_price);
        subtotal += amount;
        tax += (amount * Math.min(100, Math.max(0, item.tax_rate))) / 100;
    }
    const cleanDiscount = Math.min(Math.max(0, discount), subtotal);
    return { subtotal, tax, discount: cleanDiscount, total: subtotal - cleanDiscount + tax };
}

export function DocumentEditor({ documentId, initialKind }: { documentId?: number; initialKind?: DocumentKind }) {
    const router = useRouter();
    const { user, loading: authLoading, getAccessToken } = useAuth();
    const [doc, setDoc] = useState<SalesDocument | null>(null);
    const [form, setForm] = useState<DocumentInput>({
        kind: initialKind ?? "quote",
        contact_id: null,
        customer_name: "",
        customer_email: "",
        customer_phone: "",
        customer_address: "",
        currency: "INR",
        items: [{ ...EMPTY_LINE }],
        discount: 0,
        issue_date: new Date().toISOString().slice(0, 10),
        due_date: addDays(initialKind === "invoice" ? 15 : 30),
        notes: "",
        terms: initialKind === "invoice" ? "Payment due within 15 days." : "This quote is valid for 30 days.",
        status: "draft",
    });
    const [products, setProducts] = useState<Product[]>([]);
    const [contacts, setContacts] = useState<CRMContact[]>([]);
    const [business, setBusiness] = useState<{ name: string; website: string }>({ name: "", website: "" });
    const [loading, setLoading] = useState(Boolean(documentId));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [payment, setPayment] = useState("");

    useEffect(() => {
        if (authLoading || !user) return;
        void productsApi.list({ active_only: true }).then(setProducts).catch(() => setProducts([]));
        void crmApi.listContacts(getAccessToken, { limit: 200 }).then((data) => setContacts(data.contacts)).catch(() => setContacts([]));
        void getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet({}).then((response) => {
            const answers = (response.data?.answers ?? {}) as Record<string, Record<string, unknown>>;
            setBusiness({ name: String(answers["1"]?.business_name ?? ""), website: String(answers["1"]?.website ?? "") });
        }).catch(() => undefined);
        if (!documentId) return;
        void salesApi.get(documentId).then((loaded) => {
            setDoc(loaded);
            setForm({
                kind: loaded.kind,
                contact_id: loaded.contact_id,
                customer_name: loaded.customer_name,
                customer_email: loaded.customer_email ?? "",
                customer_phone: loaded.customer_phone ?? "",
                customer_address: loaded.customer_address,
                currency: loaded.currency,
                items: loaded.items.length ? loaded.items : [{ ...EMPTY_LINE }],
                discount: loaded.discount,
                issue_date: toDateInput(loaded.issue_date),
                due_date: toDateInput(loaded.due_date),
                notes: loaded.notes,
                terms: loaded.terms,
                status: loaded.status,
            });
        }).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load the document.")).finally(() => setLoading(false));
    }, [authLoading, user, documentId, getAccessToken]);

    const totals = useMemo(() => lineTotals(form.items, form.discount), [form.items, form.discount]);
    const isQuote = form.kind === "quote";
    const statuses = isQuote ? QUOTE_STATUSES : INVOICE_STATUSES;

    const setItem = (index: number, patch: Partial<LineItem>) =>
        setForm((prev) => ({ ...prev, items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));

    const pickProduct = (index: number, productId: string) => {
        const product = products.find((p) => p.id === Number(productId));
        if (!product) return setItem(index, { product_id: null });
        setItem(index, { product_id: product.id, description: product.name, unit_price: product.unit_price, tax_rate: product.tax_rate });
        if (form.items.length === 1 && !doc) setForm((prev) => ({ ...prev, currency: product.currency }));
    };

    const pickContact = (contactId: string) => {
        const contact = contacts.find((c) => c.id === Number(contactId));
        if (!contact) return setForm((prev) => ({ ...prev, contact_id: null }));
        setForm((prev) => ({ ...prev, contact_id: contact.id, customer_name: contact.name, customer_email: contact.email ?? "", customer_phone: contact.phone ?? "" }));
    };

    const payload = (): DocumentInput => ({
        ...form,
        customer_email: form.customer_email?.trim() || null,
        customer_phone: form.customer_phone?.trim() || null,
        issue_date: form.issue_date ? new Date(form.issue_date).toISOString() : null,
        due_date: form.due_date ? new Date(form.due_date).toISOString() : null,
        items: form.items.filter((item) => item.description.trim() || item.unit_price > 0).map((item) => ({ ...item, quantity: Number(item.quantity) || 0, unit_price: Number(item.unit_price) || 0, tax_rate: Number(item.tax_rate) || 0 })),
        discount: Number(form.discount) || 0,
    });

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            if (doc) {
                const { kind: _kind, ...changes } = payload();
                void _kind;
                setDoc(await salesApi.update(doc.id, changes));
            } else {
                const created = await salesApi.create(payload());
                router.replace(`/quotes/${created.id}`);
            }
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not save.");
        } finally {
            setSaving(false);
        }
    };

    const act = async (action: () => Promise<void>) => {
        setSaving(true);
        setError(null);
        try {
            await action();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Something went wrong.");
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>;
    }

    const balance = doc ? Math.max(0, doc.total - doc.amount_paid) : 0;

    return (
        <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8">
            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
                <div className="flex items-center gap-3">
                    <Button asChild variant="ghost" size="icon" className="text-muted-foreground hover:bg-accent"><Link href={`/quotes?kind=${form.kind}`} aria-label="Back"><ArrowLeft className="h-4 w-4" /></Link></Button>
                    <div>
                        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-foreground">
                            {doc ? doc.number : isQuote ? "New quote" : "New invoice"}
                            {doc && <DocumentStatusBadge status={doc.status} />}
                        </h1>
                        <p className="text-sm text-muted-foreground">{isQuote ? "Quote" : "Invoice"}{doc?.source_document_id ? " · created from a quote" : ""}</p>
                    </div>
                </div>
                <div className="flex flex-wrap gap-2">
                    {doc && <Button variant="outline" className="border-border" onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / PDF</Button>}
                    {doc && isQuote && (
                        <Button variant="outline" className="border-border" disabled={saving} onClick={() => void act(async () => { const invoice = await salesApi.convert(doc.id); router.push(`/quotes/${invoice.id}`); })}>
                            <FileOutput className="mr-2 h-4 w-4" />Convert to invoice
                        </Button>
                    )}
                    {doc && (
                        <Button variant="ghost" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={saving} onClick={() => void act(async () => { await salesApi.remove(doc.id); router.push(`/quotes?kind=${doc.kind}`); })}>
                            <Trash2 className="mr-2 h-4 w-4" />Delete
                        </Button>
                    )}
                    <Button onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{doc ? "Save changes" : `Create ${isQuote ? "quote" : "invoice"}`}</Button>
                </div>
            </div>

            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground print:hidden">{error}</p>}

            <div className="grid gap-6 lg:grid-cols-3 print:hidden">
                <div className="space-y-6 lg:col-span-2">
                    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
                        <h2 className="text-lg font-semibold text-foreground">Customer</h2>
                        <div className="space-y-2">
                            <Label htmlFor="d-contact">Lead from CRM</Label>
                            <select id="d-contact" className={SELECT} value={form.contact_id ?? ""} onChange={(e) => pickContact(e.target.value)}>
                                <option value="">Not linked to a lead</option>
                                {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}{c.company ? ` · ${c.company}` : ""}</option>)}
                            </select>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2"><Label htmlFor="d-name">Name</Label><Input id="d-name" className={FIELD} value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} /></div>
                            <div className="space-y-2"><Label htmlFor="d-email">Email</Label><Input id="d-email" className={FIELD} value={form.customer_email ?? ""} onChange={(e) => setForm({ ...form, customer_email: e.target.value })} /></div>
                            <div className="space-y-2"><Label htmlFor="d-phone">Phone</Label><Input id="d-phone" className={FIELD} value={form.customer_phone ?? ""} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} /></div>
                            <div className="space-y-2"><Label htmlFor="d-addr">Billing address</Label><Input id="d-addr" className={FIELD} value={form.customer_address} onChange={(e) => setForm({ ...form, customer_address: e.target.value })} /></div>
                        </div>
                    </section>

                    <section className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
                        <div className="flex items-center justify-between">
                            <h2 className="text-lg font-semibold text-foreground">Items</h2>
                            {products.length === 0 && <Link href="/products" className="text-xs text-primary hover:underline">Add products to pick from</Link>}
                        </div>
                        <div className="space-y-3">
                            {form.items.map((item, index) => (
                                <div key={index} className="grid gap-2 rounded-xl border border-border bg-raised/50 p-3 sm:grid-cols-12">
                                    <select aria-label="Product" className={`${SELECT} sm:col-span-4`} value={item.product_id ?? ""} onChange={(e) => pickProduct(index, e.target.value)}>
                                        <option value="">Custom item</option>
                                        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                    </select>
                                    <Input aria-label="Description" className={`${FIELD} sm:col-span-8`} placeholder="Description" value={item.description} onChange={(e) => setItem(index, { description: e.target.value })} />
                                    <div className="space-y-1 sm:col-span-3"><Label className="text-xs text-muted-foreground">Qty</Label><Input type="number" min={0} className={FIELD} value={item.quantity} onChange={(e) => setItem(index, { quantity: Number(e.target.value) })} /></div>
                                    <div className="space-y-1 sm:col-span-3"><Label className="text-xs text-muted-foreground">Unit price</Label><Input type="number" min={0} step="0.01" className={FIELD} value={item.unit_price} onChange={(e) => setItem(index, { unit_price: Number(e.target.value) })} /></div>
                                    <div className="space-y-1 sm:col-span-2"><Label className="text-xs text-muted-foreground">Tax %</Label><Input type="number" min={0} max={100} className={FIELD} value={item.tax_rate} onChange={(e) => setItem(index, { tax_rate: Number(e.target.value) })} /></div>
                                    <div className="flex items-end justify-between gap-2 sm:col-span-4">
                                        <p className="pb-2 text-sm font-medium text-foreground">{formatMoney(item.quantity * item.unit_price, form.currency)}</p>
                                        <Button variant="ghost" size="icon" aria-label="Remove item" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" disabled={form.items.length === 1} onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <Button variant="outline" className="border-border" onClick={() => setForm({ ...form, items: [...form.items, { ...EMPTY_LINE }] })}><Plus className="mr-1 h-4 w-4" />Add item</Button>
                    </section>

                    <section className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2 sm:p-6">
                        <div className="space-y-2"><Label htmlFor="d-notes">Notes to customer</Label><Textarea id="d-notes" rows={3} className="border-border bg-raised text-foreground" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
                        <div className="space-y-2"><Label htmlFor="d-terms">Terms</Label><Textarea id="d-terms" rows={3} className="border-border bg-raised text-foreground" value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} /></div>
                    </section>
                </div>

                <aside className="space-y-6">
                    <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
                        <h2 className="text-lg font-semibold text-foreground">Details</h2>
                        <div className="space-y-2"><Label htmlFor="d-status">Status</Label>
                            <select id="d-status" className={SELECT} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                                {statuses.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                            </select>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-2"><Label htmlFor="d-issue">Issue date</Label><Input id="d-issue" type="date" className={FIELD} value={form.issue_date ?? ""} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} /></div>
                            <div className="space-y-2"><Label htmlFor="d-due">{isQuote ? "Valid until" : "Due date"}</Label><Input id="d-due" type="date" className={FIELD} value={form.due_date ?? ""} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-2"><Label htmlFor="d-cur">Currency</Label><Input id="d-cur" maxLength={3} className={FIELD} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} /></div>
                            <div className="space-y-2"><Label htmlFor="d-disc">Discount</Label><Input id="d-disc" type="number" min={0} className={FIELD} value={form.discount} onChange={(e) => setForm({ ...form, discount: Number(e.target.value) })} /></div>
                        </div>
                    </section>

                    <section className="space-y-2 rounded-2xl border border-border bg-card p-5 text-sm">
                        <div className="flex justify-between text-secondary-foreground"><span>Subtotal</span><span>{formatMoney(totals.subtotal, form.currency)}</span></div>
                        {totals.discount > 0 && <div className="flex justify-between text-secondary-foreground"><span>Discount</span><span>−{formatMoney(totals.discount, form.currency)}</span></div>}
                        <div className="flex justify-between text-secondary-foreground"><span>Tax</span><span>{formatMoney(totals.tax, form.currency)}</span></div>
                        <div className="flex justify-between border-t border-border pt-2 text-lg font-bold text-foreground"><span>Total</span><span className="text-primary">{formatMoney(totals.total, form.currency)}</span></div>
                        {doc && !isQuote && (
                            <>
                                <div className="flex justify-between text-secondary-foreground"><span>Paid</span><span>{formatMoney(doc.amount_paid, doc.currency)}</span></div>
                                <div className="flex justify-between font-semibold text-foreground"><span>Balance due</span><span>{formatMoney(balance, doc.currency)}</span></div>
                            </>
                        )}
                    </section>

                    {doc && !isQuote && doc.status !== "void" && balance > 0 && (
                        <section className="space-y-3 rounded-2xl border border-success/25 bg-success/5 p-5">
                            <h2 className="flex items-center gap-2 font-semibold text-foreground"><Banknote className="h-4 w-4 text-success" />Record a payment</h2>
                            <div className="flex gap-2">
                                <Input type="number" min={0} step="0.01" placeholder={String(balance)} className={FIELD} value={payment} onChange={(e) => setPayment(e.target.value)} />
                                <Button disabled={saving || !(Number(payment) > 0)} onClick={() => void act(async () => { setDoc(await salesApi.pay(doc.id, Number(payment))); setPayment(""); })}>Record</Button>
                            </div>
                        </section>
                    )}
                </aside>
            </div>

            {/* Printable document: shown only when printing (Print / PDF). */}
            {doc && (
                <div id="print-area" className="hidden print:block">
                    <div className="flex items-start justify-between border-b pb-4">
                        <div>
                            <p className="text-2xl font-bold">{business.name || "Your business"}</p>
                            {business.website && <p className="text-sm">{business.website}</p>}
                        </div>
                        <div className="text-right">
                            <p className="text-xl font-bold uppercase">{isQuote ? "Quote" : "Invoice"}</p>
                            <p className="text-sm">{doc.number}</p>
                            <p className="text-sm">Issued {doc.issue_date ? new Date(doc.issue_date).toLocaleDateString() : "—"}</p>
                            {doc.due_date && <p className="text-sm">{isQuote ? "Valid until" : "Due"} {new Date(doc.due_date).toLocaleDateString()}</p>}
                        </div>
                    </div>
                    <div className="py-4 text-sm">
                        <p className="font-semibold">Bill to</p>
                        <p>{doc.customer_name}</p>
                        {doc.customer_address && <p>{doc.customer_address}</p>}
                        {doc.customer_email && <p>{doc.customer_email}</p>}
                        {doc.customer_phone && <p>{doc.customer_phone}</p>}
                    </div>
                    <table className="w-full text-sm">
                        <thead><tr className="border-b text-left"><th className="py-2">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Price</th><th className="py-2 text-right">Tax</th><th className="py-2 text-right">Amount</th></tr></thead>
                        <tbody>
                            {doc.items.map((item, i) => (
                                <tr key={i} className="border-b"><td className="py-2">{item.description}</td><td className="py-2 text-right">{item.quantity}</td><td className="py-2 text-right">{formatMoney(item.unit_price, doc.currency)}</td><td className="py-2 text-right">{item.tax_rate}%</td><td className="py-2 text-right">{formatMoney(item.amount ?? item.quantity * item.unit_price, doc.currency)}</td></tr>
                            ))}
                        </tbody>
                    </table>
                    <div className="ml-auto mt-4 w-64 space-y-1 text-sm">
                        <div className="flex justify-between"><span>Subtotal</span><span>{formatMoney(doc.subtotal, doc.currency)}</span></div>
                        {doc.discount > 0 && <div className="flex justify-between"><span>Discount</span><span>−{formatMoney(doc.discount, doc.currency)}</span></div>}
                        <div className="flex justify-between"><span>Tax</span><span>{formatMoney(doc.tax_total, doc.currency)}</span></div>
                        <div className="flex justify-between border-t pt-1 text-base font-bold"><span>Total</span><span>{formatMoney(doc.total, doc.currency)}</span></div>
                        {!isQuote && doc.amount_paid > 0 && <div className="flex justify-between"><span>Balance due</span><span>{formatMoney(balance, doc.currency)}</span></div>}
                    </div>
                    {doc.notes && <p className="mt-6 whitespace-pre-wrap text-sm">{doc.notes}</p>}
                    {doc.terms && <p className="mt-2 whitespace-pre-wrap text-xs">{doc.terms}</p>}
                </div>
            )}
        </div>
    );
}
