"use client";

import { Gauge } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { client } from "@/client/client.gen";
import { useAuth } from "@/lib/auth";

interface CurrentUsage {
    period_start: string;
    period_end: string;
    total_duration_seconds: number;
    used_amount_usd?: number | null;
}

/** Sidebar footer card: this billing period's call minutes (and cost when known). */
export function SidebarUsageCard() {
    const { user, loading } = useAuth();
    const [usage, setUsage] = useState<CurrentUsage | null>(null);

    useEffect(() => {
        if (loading || !user) return;
        let cancelled = false;
        void client
            .get<{ 200: CurrentUsage }, { 400: unknown }>({ url: "/api/v1/organizations/usage/current-period" })
            .then((response) => { if (!cancelled && response.data) setUsage(response.data); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [loading, user]);

    const minutes = usage ? Math.round(usage.total_duration_seconds / 60) : null;
    return (
        <Link
            href="/usage"
            className="block rounded-2xl border border-border bg-gradient-to-br from-accent to-card p-3 transition-colors hover:border-primary/50"
        >
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">
                <Gauge className="h-3.5 w-3.5 text-primary" />
                Usage this month
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-xl font-bold text-foreground">{minutes ?? "—"}</span>
                <span className="text-xs text-muted-foreground">call minutes</span>
            </div>
            {typeof usage?.used_amount_usd === "number" && (
                <p className="text-xs text-secondary-foreground">${usage.used_amount_usd.toFixed(2)} spent</p>
            )}
        </Link>
    );
}
