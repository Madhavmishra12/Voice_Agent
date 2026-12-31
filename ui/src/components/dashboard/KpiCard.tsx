import Link from 'next/link';

import { cn } from '@/lib/utils';

export interface Change {
    text: string;
    tone: 'good' | 'bad' | 'flat';
}

/** Percent change against the previous period of the same length. */
export function change(current: number | null | undefined, previous: number | null | undefined, lowerIsBetter = false): Change | null {
    if (current === null || current === undefined || previous === null || previous === undefined) return null;
    if (previous === 0) return current === 0 ? { text: 'No change', tone: 'flat' } : { text: 'New', tone: lowerIsBetter ? 'bad' : 'good' };
    const pct = ((current - previous) / previous) * 100;
    if (!Number.isFinite(pct) || Math.abs(pct) < 0.5) return { text: 'No change', tone: 'flat' };
    const up = pct > 0;
    return { text: `${up ? '↑' : '↓'} ${Math.abs(Math.round(pct))}%`, tone: up !== lowerIsBetter ? 'good' : 'bad' };
}

function Sparkline({ values }: { values: number[] }) {
    const max = Math.max(...values, 0);
    if (values.length < 2 || max === 0) return <div className="h-8" aria-hidden />;
    const w = 100;
    const h = 32;
    const points = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - (v / max) * (h - 4)}`);
    return (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
            <polygon points={`0,${h} ${points.join(' ')} ${w},${h}`} fill="var(--chart-1)" opacity={0.12} />
            <polyline points={points.join(' ')} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
    );
}

/**
 * A headline number. Every card has the same fixed height and the same four
 * parts (label, value, change, trend), so a row of them lines up exactly.
 */
export function KpiCard({ label, value, sub, delta, periodLabel, trend, href }: {
    label: string;
    value: string;
    sub?: string;
    delta: Change | null;
    periodLabel: string;
    trend: number[];
    href: string;
}) {
    return (
        <Link href={href} className="group flex h-[148px] flex-col rounded-md border border-border bg-card px-4 pb-3 pt-4 transition-colors hover:border-input">
            <p className="text-sm text-muted-foreground group-hover:text-foreground">{label}</p>
            <p className="mt-1 truncate text-2xl font-semibold tabular-nums tracking-tight text-foreground">{value}</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {delta && (
                    <span className={cn('mr-1 font-medium tabular-nums', delta.tone === 'good' ? 'text-success' : delta.tone === 'bad' ? 'text-destructive' : 'text-muted-foreground')}>
                        {delta.text}
                    </span>
                )}
                {delta && delta.text !== 'New' && <span className="hidden sm:inline">vs last {periodLabel}</span>}
                {delta && delta.text !== 'New' && <span className="sm:hidden">vs last {periodLabel.replace(' days', 'd')}</span>}
                {delta?.text === 'New' && <span title={`Nothing in the ${periodLabel} before`}>none before</span>}
                {sub && <span className="hidden sm:inline">{delta ? ' · ' : ''}{sub}</span>}
            </p>
            <div className="mt-auto"><Sparkline values={trend} /></div>
        </Link>
    );
}
