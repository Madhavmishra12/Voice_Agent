'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface DailyPoint {
    date: string;
    calls: number;
    connected: number;
    failed: number;
    orders: number;
    revenue: number;
    leads: number;
}

export type ActivityMetric = 'revenue' | 'orders' | 'calls' | 'leads';

function shortDate(value: string) {
    return new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

function ActivityTooltip({ active, payload, metric, money }: {
    active?: boolean;
    payload?: Array<{ payload: DailyPoint }>;
    metric: ActivityMetric;
    money: (value: number) => string;
}) {
    if (!active || !payload?.[0]) return null;
    const point = payload[0].payload;
    return (
        <div className="rounded-md border border-border bg-popover px-3 py-2 text-sm shadow-md">
            <p className="mb-1 font-medium text-foreground">{shortDate(point.date)}</p>
            {metric === 'calls' ? (
                <>
                    <p className="text-foreground">{point.calls} calls</p>
                    <p className="text-muted-foreground">{point.connected} connected, {point.failed} missed or failed</p>
                </>
            ) : metric === 'revenue' ? (
                <p className="text-foreground">{money(point.revenue)} from {point.orders} order{point.orders === 1 ? '' : 's'}</p>
            ) : metric === 'orders' ? (
                <p className="text-foreground">{point.orders} order{point.orders === 1 ? '' : 's'}</p>
            ) : (
                <p className="text-foreground">{point.leads} new lead{point.leads === 1 ? '' : 's'}</p>
            )}
        </div>
    );
}

/**
 * One bar per day: daily counts are separate numbers, so bars (not a smoothed
 * line) show them honestly. Calls split into connected and missed/failed.
 */
export function ActivityChart({ data, metric, money }: {
    data: DailyPoint[];
    metric: ActivityMetric;
    money: (value: number) => string;
}) {
    const axis = { fill: 'var(--muted-foreground)', fontSize: 12 };
    return (
        <div className="flex h-full w-full flex-col [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" role="img" aria-label={`${metric} per day`}>
            {metric === 'calls' && (
                <div className="mb-2 flex gap-4 text-xs text-muted-foreground" aria-hidden>
                    <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-chart-1" />Connected</span>
                    <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-chart-5" />Missed or failed</span>
                </div>
            )}
            <div className="min-h-0 flex-1">
            <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data} margin={{ top: 8, right: 4, left: -12, bottom: 0 }} barCategoryGap="20%">
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="date" tickFormatter={shortDate} tickLine={false} axisLine={false} minTickGap={28} tick={axis} />
                    <YAxis
                        allowDecimals={false}
                        tickLine={false}
                        axisLine={false}
                        width={metric === 'revenue' ? 56 : 36}
                        tick={axis}
                        tickCount={5}
                        tickFormatter={metric === 'revenue' ? (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(1))}k` : String(v)) : undefined}
                    />
                    <Tooltip content={<ActivityTooltip metric={metric} money={money} />} cursor={{ fill: 'var(--raised)' }} />
                    {metric === 'calls' ? (
                        <>
                            <Bar dataKey="connected" stackId="c" fill="var(--chart-1)" maxBarSize={28} />
                            <Bar dataKey="failed" stackId="c" fill="var(--chart-5)" radius={[3, 3, 0, 0]} maxBarSize={28} />
                        </>
                    ) : (
                        <Bar dataKey={metric} fill="var(--chart-1)" radius={[3, 3, 0, 0]} maxBarSize={28} />
                    )}
                </BarChart>
            </ResponsiveContainer>
            </div>
        </div>
    );
}
