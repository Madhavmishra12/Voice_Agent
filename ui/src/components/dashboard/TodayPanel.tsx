"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { crmApi, type CRMTask } from "@/components/crm/crmApi";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { formatMoney } from "@/lib/businessApi";
import { type Order, ordersApi, statusInfo, summarizeItems } from "@/lib/ordersApi";
import { recruitmentApi } from "@/lib/recruitmentApi";
import { cn } from "@/lib/utils";

/**
 * The top of the home dashboard: what is due today and what needs a person.
 * Each source loads on its own, so a module the workspace doesn't use (no
 * orders, no recruitment) simply doesn't show up.
 */

const CLOSED = new Set(["completed", "cancelled"]);

interface TodayData {
    dueOrders: Order[];
    reviewOrders: number;
    tasks: CRMTask[];
    reviewCandidates: number | null;
}

function time(value: string | null) {
    if (!value) return "Any time";
    return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function isToday(value: string | null) {
    if (!value) return false;
    const d = new Date(value);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

export function TodayPanel({ failedCalls, days }: { failedCalls: number | null; days: number }) {
    const { user, loading: authLoading, getAccessToken } = useAuth();
    const [data, setData] = useState<TodayData | null>(null);

    useEffect(() => {
        if (authLoading || !user) return;
        let cancelled = false;
        void (async () => {
            const [today, all, tasks, candidates] = await Promise.allSettled([
                ordersApi.list({ day: "today" }),
                ordersApi.list({}),
                crmApi.listTasks(getAccessToken, { status: "open" }),
                recruitmentApi.candidates({ needs_review: true, limit: 1 }),
            ]);
            if (cancelled) return;
            const value = <T,>(r: PromiseSettledResult<T>, fallback: T) => (r.status === "fulfilled" ? r.value : fallback);
            setData({
                dueOrders: value(today, [] as Order[])
                    .filter((o) => !CLOSED.has(o.status))
                    .sort((a, b) => (a.needed_at ?? "").localeCompare(b.needed_at ?? "")),
                reviewOrders: value(all, [] as Order[]).filter((o) => o.needs_review && !CLOSED.has(o.status)).length,
                tasks: value(tasks, [] as CRMTask[]),
                reviewCandidates: candidates.status === "fulfilled" ? candidates.value.total : null,
            });
        })();
        return () => { cancelled = true; };
    }, [authLoading, user, getAccessToken]);

    if (!data) {
        return (
            <div className="grid gap-8 lg:grid-cols-3">
                <Skeleton className="h-[284px] rounded-md lg:col-span-2" />
                <Skeleton className="h-[284px] rounded-md" />
            </div>
        );
    }

    const now = Date.now();
    const overdue = data.tasks.filter((t) => t.due_at && new Date(t.due_at).getTime() < now);
    const dueTasks = data.tasks.filter((t) => isToday(t.due_at) && new Date(t.due_at as string).getTime() >= now);

    const attention = [
        { count: data.reviewOrders, text: data.reviewOrders === 1 ? "order needs a check" : "orders need a check", href: "/orders", tone: "warning" },
        { count: overdue.length, text: overdue.length === 1 ? "follow-up is overdue" : "follow-ups are overdue", href: "/calendar", tone: "destructive" },
        { count: data.reviewCandidates ?? 0, text: data.reviewCandidates === 1 ? "candidate needs a check" : "candidates need a check", href: "/recruitment/candidates", tone: "warning" },
        { count: failedCalls ?? 0, text: `${failedCalls === 1 ? "call was" : "calls were"} missed or failed in the last ${days} days`, href: "/usage", tone: "destructive" },
    ].filter((item) => item.count > 0);

    return (
        <div className="grid gap-6 lg:grid-cols-3">
            <section className="space-y-3 lg:col-span-2">
                <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold text-foreground">
                        Due today
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                            {data.dueOrders.length} order{data.dueOrders.length === 1 ? "" : "s"}, {dueTasks.length} follow-up{dueTasks.length === 1 ? "" : "s"}
                        </span>
                    </h2>
                    <Link href="/orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">All orders<ArrowRight className="h-3.5 w-3.5" /></Link>
                </div>
                <div className="h-[248px] overflow-y-auto rounded-md border border-border bg-card">
                    {data.dueOrders.length === 0 && dueTasks.length === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
                            <p className="text-sm font-medium text-foreground">Nothing is due today</p>
                            <p className="text-sm text-muted-foreground">Orders and follow-ups due today will show here.</p>
                        </div>
                    ) : (
                        <ul className="divide-y divide-border/70">
                            {data.dueOrders.map((order) => (
                                <li key={`o${order.id}`}>
                                    <Link href="/orders" className="flex items-start gap-4 px-4 py-3 transition-colors hover:bg-raised/60">
                                        <span className="w-16 shrink-0 pt-px text-sm font-medium tabular-nums text-foreground">{time(order.needed_at)}</span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-foreground">
                                                {order.customer_name || "Unknown caller"}
                                                <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{order.number}</span>
                                            </span>
                                            <span className="block truncate text-xs text-muted-foreground">
                                                {order.fulfilment === "delivery" ? "Delivery" : "Pickup"}: {summarizeItems(order.items) || "no items"}
                                            </span>
                                        </span>
                                        <span className="hidden shrink-0 text-sm tabular-nums text-secondary-foreground sm:block">{order.total !== null ? formatMoney(order.total, order.currency) : "—"}</span>
                                        <span className="flex w-24 shrink-0 items-center gap-2 text-sm text-secondary-foreground">
                                            <span aria-hidden className={cn("h-2 w-2 rounded-full", statusInfo(order.status).dot)} />{statusInfo(order.status).label}
                                        </span>
                                    </Link>
                                </li>
                            ))}
                            {dueTasks.map((task) => (
                                <li key={`t${task.id}`}>
                                    <Link href="/calendar" className="flex items-start gap-4 px-4 py-3 transition-colors hover:bg-raised/60">
                                        <span className="w-16 shrink-0 pt-px text-sm font-medium tabular-nums text-foreground">{time(task.due_at)}</span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-foreground">{task.title}</span>
                                            <span className="block truncate text-xs text-muted-foreground">Follow-up{task.contact_name ? ` with ${task.contact_name}` : ""}</span>
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </section>

            <section className="space-y-3">
                <h2 className="text-base font-semibold text-foreground">Needs you</h2>
                <div className="h-[248px] overflow-y-auto rounded-md border border-border bg-card">
                    {attention.length === 0 ? (
                        <div className="flex h-full flex-col items-center justify-center gap-1 text-center">
                            <p className="text-sm font-medium text-foreground">All clear</p>
                            <p className="text-sm text-muted-foreground">Nothing is waiting on you.</p>
                        </div>
                    ) : (
                        <ul className="divide-y divide-border/70">
                            {attention.map((item) => (
                                <li key={item.href + item.text}>
                                    <Link href={item.href} className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/60">
                                        <span className={cn("w-8 text-lg font-semibold tabular-nums", item.tone === "warning" ? "text-warning" : "text-destructive")}>{item.count}</span>
                                        <span className="flex-1 text-sm text-foreground">{item.text}</span>
                                        <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground" />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </section>
        </div>
    );
}
