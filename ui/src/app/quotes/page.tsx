"use client";

import { FileText, Loader2, Plus, ReceiptText, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { PageLayout } from "@/components/layout/PageLayout";
import { DocumentStatusBadge } from "@/components/sales/DocumentStatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { type DocumentKind, formatMoney, salesApi, type SalesDocument } from "@/lib/businessApi";
import { cn } from "@/lib/utils";

export default function QuotesPage() {
    const { user, loading: authLoading } = useAuth();
    const [kind, setKind] = useState<DocumentKind>("quote");
    const [documents, setDocuments] = useState<SalesDocument[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");

    useEffect(() => {
        const requested = new URLSearchParams(window.location.search).get("kind");
        if (requested === "invoice") setKind("invoice");
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setDocuments(await salesApi.list());
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load documents.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (authLoading || !user) return;
        void load();
    }, [authLoading, user, load]);

    const ofKind = documents.filter((d) => d.kind === kind);
    const query = search.trim().toLowerCase();
    const visible = ofKind.filter((d) => !query || d.number.toLowerCase().includes(query) || d.customer_name.toLowerCase().includes(query));
    const currency = ofKind[0]?.currency ?? "INR";
    const sum = (rows: SalesDocument[], pick: (d: SalesDocument) => number) => rows.reduce((total, d) => total + pick(d), 0);
    const tiles = kind === "quote"
        ? [
            { label: "Open quotes", value: String(ofKind.filter((d) => ["draft", "sent"].includes(d.status)).length) },
            { label: "Open value", value: formatMoney(sum(ofKind.filter((d) => ["draft", "sent"].includes(d.status)), (d) => d.total), currency) },
            { label: "Accepted", value: String(ofKind.filter((d) => d.status === "accepted").length) },
            { label: "Accepted value", value: formatMoney(sum(ofKind.filter((d) => d.status === "accepted"), (d) => d.total), currency) },
        ]
        : [
            { label: "Invoiced", value: formatMoney(sum(ofKind.filter((d) => d.status !== "void"), (d) => d.total), currency) },
            { label: "Collected", value: formatMoney(sum(ofKind, (d) => d.amount_paid), currency) },
            { label: "Outstanding", value: formatMoney(sum(ofKind.filter((d) => !["void", "draft"].includes(d.status)), (d) => d.total - d.amount_paid), currency) },
            { label: "Overdue", value: String(ofKind.filter((d) => d.status === "overdue" || (d.due_date && new Date(d.due_date) < new Date() && !["paid", "void"].includes(d.status))).length) },
        ];

    return (
        <PageLayout
            title="Quote & Invoice"
            description="Send quotes to leads, turn accepted quotes into invoices and track payments."
            actions={
                <div className="flex gap-2">
                    <Button asChild variant="outline" className="border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">
                        <Link href="/quotes/new?kind=quote"><Plus className="mr-1 h-4 w-4" />New quote</Link>
                    </Button>
                    <Button asChild><Link href="/quotes/new?kind=invoice"><Plus className="mr-1 h-4 w-4" />New invoice</Link></Button>
                </div>
            }
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div role="tablist" className="inline-flex rounded-xl bg-raised p-1">
                    {(["quote", "invoice"] as const).map((id) => (
                        <button key={id} role="tab" type="button" aria-selected={kind === id} onClick={() => setKind(id)}
                            className={cn("flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium transition", kind === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                            {id === "quote" ? <FileText className="h-4 w-4" /> : <ReceiptText className="h-4 w-4" />}
                            {id === "quote" ? "Quotes" : "Invoices"}
                            <span className="text-xs opacity-70">{documents.filter((d) => d.kind === id).length}</span>
                        </button>
                    ))}
                </div>
                <div className="relative w-full max-w-xs">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number or customer" className="h-10 border-border bg-raised pl-9 text-foreground placeholder:text-muted-foreground" />
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {tiles.map((tile) => (
                    <div key={tile.label} className="rounded-2xl border border-border bg-card p-4">
                        <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{tile.label}</p>
                        <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">{tile.value}</p>
                    </div>
                ))}
            </div>

            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            ) : visible.length === 0 ? (
                <div className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 py-20 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-primary">{kind === "quote" ? <FileText className="h-7 w-7" /> : <ReceiptText className="h-7 w-7" />}</span>
                    <p className="mt-4 font-semibold text-foreground">{ofKind.length ? "Nothing matches your search" : kind === "quote" ? "No quotes yet" : "No invoices yet"}</p>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">Pick a lead from your CRM, add products and send a printable PDF.</p>
                    {!ofKind.length && <Button asChild className="mt-5"><Link href={`/quotes/new?kind=${kind}`}><Plus className="mr-1 h-4 w-4" />Create {kind === "quote" ? "a quote" : "an invoice"}</Link></Button>}
                </div>
            ) : (
                <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                    <table className="w-full min-w-[720px] text-sm">
                        <thead>
                            <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                                <th className="px-5 py-3 font-semibold">Number</th>
                                <th className="px-5 py-3 font-semibold">Customer</th>
                                <th className="px-5 py-3 font-semibold">Issued</th>
                                <th className="px-5 py-3 font-semibold">{kind === "quote" ? "Valid until" : "Due"}</th>
                                <th className="px-5 py-3 text-right font-semibold">Total</th>
                                {kind === "invoice" && <th className="px-5 py-3 text-right font-semibold">Balance</th>}
                                <th className="px-5 py-3 font-semibold">Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visible.map((d) => (
                                <tr key={d.id} className="border-b border-border/60 last:border-0 hover:bg-raised/50">
                                    <td className="px-5 py-3"><Link href={`/quotes/${d.id}`} className="font-semibold text-primary hover:underline">{d.number}</Link></td>
                                    <td className="px-5 py-3 text-foreground">{d.customer_name}</td>
                                    <td className="px-5 py-3 text-muted-foreground">{d.issue_date ? new Date(d.issue_date).toLocaleDateString() : "—"}</td>
                                    <td className="px-5 py-3 text-muted-foreground">{d.due_date ? new Date(d.due_date).toLocaleDateString() : "—"}</td>
                                    <td className="px-5 py-3 text-right font-medium text-foreground">{formatMoney(d.total, d.currency)}</td>
                                    {kind === "invoice" && <td className="px-5 py-3 text-right text-secondary-foreground">{formatMoney(Math.max(0, d.total - d.amount_paid), d.currency)}</td>}
                                    <td className="px-5 py-3"><DocumentStatusBadge status={d.status} /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </PageLayout>
    );
}
