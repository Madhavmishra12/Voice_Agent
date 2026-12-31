"use client";

import { Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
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
    const [showArchived, setShowArchived] = useState(false);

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
    const archivedCount = products.filter((p) => !p.is_active).length;
    const activeCount = products.length - archivedCount;
    const visible = products.filter((p) => (showArchived || p.is_active) && (!query || p.name.toLowerCase().includes(query) || (p.sku ?? "").toLowerCase().includes(query) || (p.description ?? "").toLowerCase().includes(query)));

    return (
        <PageLayout
            title="Menu"
            description="What you sell, with prices. Your order-taking AI agent reads this list on every call, so the price here is the price it quotes."
            actions={<Button onClick={() => open(null)}><Plus className="mr-1 h-4 w-4" />Add item</Button>}
        >
            {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, category or SKU" className={cn(FIELD, "pl-9")} />
                </div>
                <p className="text-sm text-muted-foreground"><span className="font-medium tabular-nums text-foreground">{activeCount}</span> items on the menu</p>
                {archivedCount > 0 && (
                    <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
                        <Switch checked={showArchived} onCheckedChange={setShowArchived} aria-label="Show archived items" />
                        Show archived ({archivedCount})
                    </label>
                )}
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            ) : visible.length === 0 ? (
                <div className="rounded-md border border-dashed border-border px-6 py-16 text-center">
                    <p className="font-medium text-foreground">{products.length ? "No items match your search" : "Your menu is empty"}</p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Add what you sell with a price. The AI agent quotes from this list.</p>
                    {!products.length && <Button className="mt-5" onClick={() => open(null)}><Plus className="mr-1 h-4 w-4" />Add your first item</Button>}
                </div>
            ) : (
                <div className="overflow-x-auto rounded-md border border-border">
                    <table className="w-full min-w-[680px] text-sm">
                        <thead className="bg-card">
                            <tr className="border-b border-border text-left text-xs text-muted-foreground">
                                <th className="px-5 py-2.5 font-medium">Product</th>
                                <th className="px-5 py-2.5 font-medium">SKU</th>
                                <th className="px-5 py-2.5 text-right font-medium">Price</th>
                                <th className="px-5 py-2.5 text-right font-medium">Tax</th>
                                <th className="px-5 py-2.5 font-medium">Status</th>
                                <th className="px-5 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {visible.map((product) => (
                                <tr key={product.id} className={cn("border-b border-border/70 transition-colors last:border-0 hover:bg-raised/60", !product.is_active && "opacity-60")}>
                                    <td className="px-5 py-3">
                                        <p className="font-medium text-foreground">{product.name}</p>
                                        {product.description && <p className="max-w-md truncate text-xs text-muted-foreground">{product.description}</p>}
                                    </td>
                                    <td className="px-5 py-3 text-secondary-foreground">{product.sku || "—"}</td>
                                    <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-foreground">{formatMoney(product.unit_price, product.currency)}<span className="text-xs font-normal text-muted-foreground"> / {product.unit}</span></td>
                                    <td className="px-5 py-3 text-right text-secondary-foreground">{product.tax_rate}%</td>
                                    <td className="px-5 py-3">
                                        <span className="inline-flex items-center gap-2 text-sm text-secondary-foreground">
                                            <span aria-hidden className={cn("h-2 w-2 rounded-full", product.is_active ? "bg-success" : "bg-muted-foreground/60")} />
                                            {product.is_active ? "On the menu" : "Archived"}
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
