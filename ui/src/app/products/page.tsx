"use client";

import { Loader2, Package, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { formatMoney, type Product, type ProductInput, productsApi } from "@/lib/businessApi";
import { cn } from "@/lib/utils";

const EMPTY: ProductInput = { name: "", sku: "", description: "", unit_price: 0, currency: "INR", tax_rate: 18, unit: "unit", is_active: true };
const FIELD = "h-11 border-border bg-raised text-foreground placeholder:text-muted-foreground";

export default function ProductsPage() {
    const { user, loading: authLoading } = useAuth();
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [editing, setEditing] = useState<Product | null>(null);
    const [form, setForm] = useState<ProductInput | null>(null);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setError(null);
        try {
            setProducts(await productsApi.list());
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load products.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (authLoading || !user) return;
        void load();
    }, [authLoading, user, load]);

    const open = (product: Product | null) => {
        setEditing(product);
        setForm(product ? { ...product, sku: product.sku ?? "" } : { ...EMPTY });
    };

    const save = async () => {
        if (!form) return;
        setSaving(true);
        setError(null);
        try {
            const body = { ...form, sku: form.sku?.trim() || null, unit_price: Number(form.unit_price) || 0, tax_rate: Number(form.tax_rate) || 0 };
            if (editing) await productsApi.update(editing.id, body);
            else await productsApi.create(body);
            setForm(null);
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not save the product.");
        } finally {
            setSaving(false);
        }
    };

    const remove = async (product: Product) => {
        try {
            await productsApi.remove(product.id);
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not delete the product.");
        }
    };

    const query = search.trim().toLowerCase();
    const visible = products.filter((p) => !query || p.name.toLowerCase().includes(query) || (p.sku ?? "").toLowerCase().includes(query));

    return (
        <PageLayout
            title="Menu"
            description="What you sell, with prices. Your order-taking AI agent reads this list on every call, so the price here is the price it quotes."
            actions={<Button onClick={() => open(null)}><Plus className="mr-1 h-4 w-4" />Add item</Button>}
        >
            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            <div className="relative max-w-sm">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or SKU" className={cn(FIELD, "pl-9")} />
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            ) : visible.length === 0 ? (
                <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 py-20 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-primary"><Package className="h-7 w-7" /></span>
                    <p className="mt-4 font-semibold text-foreground">{products.length ? "No items match your search" : "Your menu is empty"}</p>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">Add what you sell with a price. The AI agent quotes from this list.</p>
                    {!products.length && <Button className="mt-5" onClick={() => open(null)}><Plus className="mr-1 h-4 w-4" />Add your first item</Button>}
                </div>
            ) : (
                <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                    <table className="w-full min-w-[680px] text-sm">
                        <thead>
                            <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                                <th className="px-5 py-3 font-semibold">Product</th>
                                <th className="px-5 py-3 font-semibold">SKU</th>
                                <th className="px-5 py-3 text-right font-semibold">Price</th>
                                <th className="px-5 py-3 text-right font-semibold">Tax</th>
                                <th className="px-5 py-3 font-semibold">Status</th>
                                <th className="px-5 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {visible.map((product) => (
                                <tr key={product.id} className="border-b border-border/60 last:border-0 hover:bg-raised/50">
                                    <td className="px-5 py-3">
                                        <p className="font-medium text-foreground">{product.name}</p>
                                        {product.description && <p className="max-w-md truncate text-xs text-muted-foreground">{product.description}</p>}
                                    </td>
                                    <td className="px-5 py-3 text-secondary-foreground">{product.sku || "—"}</td>
                                    <td className="px-5 py-3 text-right font-medium text-foreground">{formatMoney(product.unit_price, product.currency)}<span className="text-xs font-normal text-muted-foreground"> / {product.unit}</span></td>
                                    <td className="px-5 py-3 text-right text-secondary-foreground">{product.tax_rate}%</td>
                                    <td className="px-5 py-3">
                                        <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", product.is_active ? "border-success/30 bg-success/10 text-success" : "border-border bg-raised text-muted-foreground")}>
                                            {product.is_active ? "Active" : "Archived"}
                                        </span>
                                    </td>
                                    <td className="px-5 py-3 text-right">
                                        <div className="flex justify-end gap-1">
                                            <Button variant="ghost" size="icon" aria-label={`Edit ${product.name}`} className="h-8 w-8 text-muted-foreground hover:bg-accent hover:text-accent-foreground" onClick={() => open(product)}><Pencil className="h-4 w-4" /></Button>
                                            <Button variant="ghost" size="icon" aria-label={`Delete ${product.name}`} className="h-8 w-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => void remove(product)}><Trash2 className="h-4 w-4" /></Button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <Dialog open={form !== null} onOpenChange={(next) => { if (!next) setForm(null); }}>
                <DialogContent className="border-border bg-card sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{editing ? "Edit product" : "Add product"}</DialogTitle>
                        <DialogDescription>Prices are before tax. The tax rate is added on quotes and invoices.</DialogDescription>
                    </DialogHeader>
                    {form && (
                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2 sm:col-span-2">
                                <Label htmlFor="p-name">Name</Label>
                                <Input id="p-name" className={FIELD} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Chocolate Truffle Cake" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="p-sku">SKU <span className="text-muted-foreground">(optional)</span></Label>
                                <Input id="p-sku" className={FIELD} value={form.sku ?? ""} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="p-unit">Unit</Label>
                                <Input id="p-unit" className={FIELD} value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="kg, piece, box" />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="p-price">Unit price</Label>
                                <Input id="p-price" type="number" min={0} step="0.01" className={FIELD} value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: Number(e.target.value) })} />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-2">
                                    <Label htmlFor="p-cur">Currency</Label>
                                    <Input id="p-cur" maxLength={3} className={FIELD} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="p-tax">Tax %</Label>
                                    <Input id="p-tax" type="number" min={0} max={100} className={FIELD} value={form.tax_rate} onChange={(e) => setForm({ ...form, tax_rate: Number(e.target.value) })} />
                                </div>
                            </div>
                            <div className="space-y-2 sm:col-span-2">
                                <Label htmlFor="p-desc">Description</Label>
                                <Textarea id="p-desc" className="border-border bg-raised text-foreground" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                            </div>
                            <label className="flex items-center gap-3 text-sm text-foreground sm:col-span-2">
                                <Switch checked={form.is_active} onCheckedChange={(checked) => setForm({ ...form, is_active: checked })} />
                                Available: the AI agent offers it
                            </label>
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setForm(null)}>Cancel</Button>
                        <Button onClick={() => void save()} disabled={saving || !form?.name.trim()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save product</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </PageLayout>
    );
}
