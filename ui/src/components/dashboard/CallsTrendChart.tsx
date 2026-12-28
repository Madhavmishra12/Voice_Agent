'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface DailyPoint {
    date: string;
    calls: number;
    connected: number;
    failed: number;
}

function shortDate(value: string) {
    return new Date(`${value}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function TrendTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: DailyPoint }> }) {
    if (!active || !payload?.[0]) return null;
    const point = payload[0].payload;
    return (
        <div className="rounded-lg border bg-popover p-3 text-sm shadow-lg">
            <p className="mb-1 font-semibold">{shortDate(point.date)}</p>
            <p>Calls: <span className="font-medium">{point.calls}</span></p>
            <p className="text-muted-foreground">Connected: {point.connected}</p>
            <p className="text-muted-foreground">Missed / failed: {point.failed}</p>
        </div>
    );
}

/** Calls per day: one series, crosshair tooltip with the day's breakdown. */
export function CallsTrendChart({ data }: { data: DailyPoint[] }) {
    return (
        <div className="h-64 w-full" role="img" aria-label="Calls per day">
            <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                        <linearGradient id="callsFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                            <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                        </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
                    <XAxis
                        dataKey="date"
                        tickFormatter={shortDate}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={24}
                        tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                    />
                    <YAxis
                        allowDecimals={false}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
                    />
                    <Tooltip content={<TrendTooltip />} cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }} />
                    <Area
                        type="monotone"
                        dataKey="calls"
                        stroke="var(--primary)"
                        strokeWidth={2}
                        fill="url(#callsFill)"
                        activeDot={{ r: 5, strokeWidth: 2, stroke: 'var(--card)' }}
                    />
                </AreaChart>
            </ResponsiveContainer>
        </div>
    );
}
