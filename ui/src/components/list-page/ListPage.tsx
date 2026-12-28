"use client";

import { ArrowUpDown, type LucideIcon, Search } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Shared pieces for list pages: toolbar, stat tiles and a grid table. */

export interface ListTab<K extends string> {
    key: K;
    label: string;
    count: number;
}

export interface ListSort<K extends string> {
    key: K;
    label: string;
}

interface ListToolbarProps<T extends string, S extends string> {
    search: string;
    onSearch: (value: string) => void;
    placeholder: string;
    tabs: ListTab<T>[];
    tab: T;
    onTab: (tab: T) => void;
    sorts?: ListSort<S>[];
    sort?: S;
    onSort?: (sort: S) => void;
    actions?: ReactNode;
}

export function ListToolbar<T extends string, S extends string>({
    search, onSearch, placeholder, tabs, tab, onTab, sorts, sort, onSort, actions,
}: ListToolbarProps<T, S>) {
    return (
        <div className="flex flex-wrap items-center gap-3">
            <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
                <span className="sr-only">{placeholder}</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                    value={search}
                    onChange={(event) => onSearch(event.target.value)}
                    placeholder={placeholder}
                    className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                />
            </label>
            <div role="tablist" className="flex items-center gap-1 rounded-xl border border-border bg-card p-1">
                {tabs.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.key}
                        onClick={() => onTab(item.key)}
                        className={cn(
                            "inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors",
                            tab === item.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-raised hover:text-foreground",
                        )}
                    >
                        {item.label}
                        <span className={cn("text-xs tabular-nums", tab === item.key ? "opacity-80" : "opacity-70")}>{item.count}</span>
                    </button>
                ))}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
                {sorts && sort && onSort && (
                    <label className="relative">
                        <span className="sr-only">Sort</span>
                        <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <select
                            value={sort}
                            onChange={(event) => onSort(event.target.value as S)}
                            className="h-10 appearance-none rounded-xl border border-border bg-card pl-9 pr-4 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                        >
                            {sorts.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                        </select>
                    </label>
                )}
                {actions}
            </div>
        </div>
    );
}

export interface StatTile {
    label: string;
    value: ReactNode;
    icon: LucideIcon;
}

export function StatTiles({ items }: { items: StatTile[] }) {
    return (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {items.map(({ label, value, icon: Icon }) => (
                <div key={label} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-raised text-primary">
                        <Icon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                        <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
                        <p className="text-xl font-semibold tabular-nums text-foreground">{value}</p>
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Grid table: pass the same `columns` template to the header and every row. */
export function ListTable({ columns, headers, children, empty }: {
    columns: string;
    headers: { label: string; align?: "left" | "center" | "right" }[];
    children: ReactNode;
    empty?: ReactNode;
}) {
    return (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <div className="min-w-[760px]">
                <div className="grid items-center gap-3 border-b border-border bg-raised px-4 py-3" style={{ gridTemplateColumns: columns }}>
                    {headers.map((header) => (
                        <span key={header.label} className={cn(
                            "text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground",
                            header.align === "center" && "text-center",
                            header.align === "right" && "text-right",
                        )}>{header.label}</span>
                    ))}
                </div>
                {empty ?? <div className="divide-y divide-border">{children}</div>}
            </div>
        </div>
    );
}

export function ListEmpty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text: string; action?: ReactNode }) {
    return (
        <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <span className="mb-1 flex h-14 w-14 items-center justify-center rounded-2xl bg-raised text-primary"><Icon className="h-6 w-6" /></span>
            <p className="font-semibold text-foreground">{title}</p>
            <p className="max-w-md text-sm text-muted-foreground">{text}</p>
            {action && <div className="mt-3">{action}</div>}
        </div>
    );
}

export function StatusPill({ tone, children }: { tone: "live" | "paused" | "draft" | "error" | "muted"; children: ReactNode }) {
    const tones = {
        live: "border-success/30 bg-success/10 text-success",
        paused: "border-warning/30 bg-warning/10 text-warning",
        draft: "border-border bg-raised text-muted-foreground",
        error: "border-destructive/30 bg-destructive/10 text-destructive",
        muted: "border-border bg-raised text-muted-foreground",
    } as const;
    return <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", tones[tone])}>
        <span className="h-1.5 w-1.5 rounded-full bg-current" />{children}
    </span>;
}
