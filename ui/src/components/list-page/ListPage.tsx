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
                    className="h-9 w-full rounded-md border border-border bg-transparent pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                />
            </label>
            <div role="tablist" className="flex items-center rounded-md border border-border p-0.5">
                {tabs.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.key}
                        onClick={() => onTab(item.key)}
                        className={cn(
                            "inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-sm transition-colors",
                            tab === item.key ? "bg-raised font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                    >
                        {item.label}
                        <span className="text-xs tabular-nums text-muted-foreground">{item.count}</span>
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
                            className="h-9 appearance-none rounded-md border border-border bg-transparent pl-9 pr-4 text-sm text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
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
    /** Kept for callers; not drawn (see ui/DESIGN.md: no icon per number). */
    icon?: LucideIcon;
}

/** Summary numbers as one quiet row, not a card per number. */
export function StatTiles({ items }: { items: StatTile[] }) {
    return (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {items.map(({ label, value }) => (
                <div key={label} className="flex items-baseline gap-2">
                    <dd className="text-lg font-semibold tabular-nums text-foreground">{value}</dd>
                    <dt className="text-muted-foreground">{label}</dt>
                </div>
            ))}
        </dl>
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
        <div className="overflow-x-auto rounded-md border border-border">
            <div className="min-w-[760px]">
                <div className="grid items-center gap-3 border-b border-border bg-card px-4 py-2.5" style={{ gridTemplateColumns: columns }}>
                    {headers.map((header) => (
                        <span key={header.label} className={cn(
                            "text-xs font-medium text-muted-foreground",
                            header.align === "center" && "text-center",
                            header.align === "right" && "text-right",
                        )}>{header.label}</span>
                    ))}
                </div>
                {empty ?? <div className="divide-y divide-border/70">{children}</div>}
            </div>
        </div>
    );
}

export function ListEmpty({ title, text, action }: { icon?: LucideIcon; title: string; text: string; action?: ReactNode }) {
    return (
        <div className="flex flex-col items-center gap-1 px-6 py-14 text-center">
            <p className="font-medium text-foreground">{title}</p>
            <p className="max-w-md text-sm text-muted-foreground">{text}</p>
            {action && <div className="mt-3">{action}</div>}
        </div>
    );
}

/** A status as a coloured dot and a label (no pill). */
export function StatusPill({ tone, children }: { tone: "live" | "paused" | "draft" | "error" | "muted"; children: ReactNode }) {
    const dots = {
        live: "bg-success",
        paused: "bg-warning",
        draft: "bg-muted-foreground/60",
        error: "bg-destructive",
        muted: "bg-muted-foreground/60",
    } as const;
    return <span className="inline-flex items-center gap-2 text-sm text-secondary-foreground">
        <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", dots[tone])} />{children}
    </span>;
}
