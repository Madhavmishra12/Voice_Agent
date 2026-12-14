'use client';

import {
    BarChart3,
    CalendarDays,
    CheckCheck,
    Clock3,
    FileText,
    Hourglass,
    type LucideIcon,
    Phone,
    PhoneCall,
    PhoneOff,
    PhoneOutgoing,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { client } from '@/client/client.gen';
import { getPreferencesApiV1OrganizationsPreferencesGet } from '@/client/sdk.gen';
import { PageLayout } from '@/components/layout/PageLayout';
import { type LbsFeedbackCategories,LbsFeedbackTabs } from '@/components/reports/LbsFeedbackTabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { detailFromError } from '@/lib/apiError';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/dateTime';

type LbsMetrics = {
    calls_attempted: number;
    calls_connected: number;
    calls_completed: number;
    callback_requests: number;
    unreachable_numbers: number;
    minutes_consumed: number;
    pending_minutes: number;
    pending_calls: number;
};

type ScoreDimension = {
    key: string;
    label: string;
    average: number | null;
    responses: number;
    distribution: Record<string, number>;
};

type LbsDashboard = {
    workflow_id: number;
    workflow_name: string;
    start_date: string | null;
    end_date: string | null;
    timezone: string;
    metrics: LbsMetrics;
    overall_satisfaction: number | null;
    overall_score_responses: number;
    score_distribution: Record<string, number>;
    dimensions: ScoreDimension[];
    feedback_categories: LbsFeedbackCategories;
    recommendations: { area: string; average: number | null; action: string }[];
    breakdowns: { type: string; group: string; calls: number; average: number }[];
    breakdown_notice: string | null;
    recent_calls: {
        run_id: number;
        created_at: string | null;
        status: string;
        duration_seconds: number;
        transcript_available: boolean;
        score_count: number;
    }[];
};

function MetricCard({
    title,
    value,
    detail,
    icon: Icon,
}: {
    title: string;
    value: string;
    detail: string;
    icon: LucideIcon;
}) {
    return (
        <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{title}</CardTitle>
                <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
                <div className="text-2xl font-bold">{value}</div>
                <p className="text-xs text-muted-foreground">{detail}</p>
            </CardContent>
        </Card>
    );
}

function ScoreBar({ average }: { average: number | null }) {
    return (
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-label={average === null ? 'No score yet' : `${average} out of 5`}>
            {average !== null && (
                <div className="h-full rounded-full bg-cta" style={{ width: `${Math.min(100, Math.max(0, average * 20))}%` }} />
            )}
        </div>
    );
}

function DistributionChart({ distribution }: { distribution: Record<string, number> }) {
    const maxCount = Math.max(1, ...Object.values(distribution));
    return (
        <div className="flex h-40 items-end justify-around gap-3 border-b px-2 pb-2">
            {[1, 2, 3, 4, 5].map((score) => {
                const count = distribution[String(score)] ?? 0;
                return (
                    <div key={score} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                        <span className="text-xs font-medium">{count}</span>
                        <div
                            className="w-full max-w-12 rounded-t bg-cta/80"
                            style={{ height: `${Math.max(count ? 8 : 0, count / maxCount * 100)}%` }}
                            title={`${count} parent score${count === 1 ? '' : 's'} of ${score}`}
                        />
                        <span className="text-xs text-muted-foreground">{score}</span>
                    </div>
                );
            })}
        </div>
    );
}

function formatMinutes(minutes: number): string {
    return `${minutes.toLocaleString(undefined, { maximumFractionDigits: 1 })} min`;
}

export default function CallAnalyticsPage() {
    const auth = useAuth();
    const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [appliedRange, setAppliedRange] = useState({ startDate: '', endDate: '' });
    const [dashboard, setDashboard] = useState<LbsDashboard | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!auth.isAuthenticated) return;
        void getPreferencesApiV1OrganizationsPreferencesGet().then((response) => {
            if (!response.error && response.data?.timezone) setTimezone(response.data.timezone);
        });
    }, [auth.isAuthenticated]);

    const loadDashboard = useCallback(async () => {
        if (!auth.isAuthenticated) return;
        setLoading(true);
        setError(null);
        try {
            const response = await client.get<
                { 200: LbsDashboard },
                { 404: unknown; 422: unknown }
            >({
                url: '/api/v1/organizations/reports/lbs-feedback',
                query: {
                    timezone,
                    ...(appliedRange.startDate && { start_date: appliedRange.startDate }),
                    ...(appliedRange.endDate && { end_date: appliedRange.endDate }),
                },
            });
            if (response.error) throw new Error(detailFromError(response.error, 'Could not load the Vidya LBS dashboard'));
            setDashboard(response.data ?? null);
        } catch (fetchError) {
            setDashboard(null);
            setError(fetchError instanceof Error ? fetchError.message : 'Could not load the Vidya LBS dashboard');
        } finally {
            setLoading(false);
        }
    }, [appliedRange, auth.isAuthenticated, timezone]);

    useEffect(() => {
        void loadDashboard();
    }, [loadDashboard]);

    const applyDateRange = () => {
        if (startDate && endDate && startDate > endDate) {
            setDashboard(null);
            setError('The start date must be on or before the end date.');
            return;
        }
        setAppliedRange({ startDate, endDate });
    };

    const showAllTime = () => {
        setStartDate('');
        setEndDate('');
        setAppliedRange({ startDate: '', endDate: '' });
    };

    const periodLabel = appliedRange.startDate || appliedRange.endDate
        ? `${appliedRange.startDate || 'Beginning'} – ${appliedRange.endDate || 'Today'}`
        : 'All Vidya call history';
    const metrics = dashboard?.metrics;

    return (
        <PageLayout
            title="Vidya LBS Feedback"
            description="Call outcomes, hostel satisfaction, parent feedback, and cases that need follow-up."
            actions={(
                <Button asChild variant="outline">
                    <Link href="/transcripts"><FileText className="mr-2 h-4 w-4" />Vidya transcripts</Link>
                </Button>
            )}
        >
            <section className="space-y-6">
                <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
                    <div className="space-y-2">
                        <Label htmlFor="lbs-start-date">From</Label>
                        <Input id="lbs-start-date" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="lbs-end-date">To</Label>
                        <Input id="lbs-end-date" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
                    </div>
                    <Button onClick={applyDateRange} disabled={loading}><CalendarDays className="mr-2 h-4 w-4" />Apply dates</Button>
                    <Button variant="ghost" onClick={showAllTime} disabled={loading}>All time</Button>
                    <p className="ml-auto text-sm text-muted-foreground">{periodLabel} · {timezone}</p>
                </div>

                {error && <Card role="alert" className="border-destructive/40 p-4 text-sm text-destructive">{error}</Card>}

                {loading ? (
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-28" />)}</div>
                ) : dashboard && metrics ? (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                            <MetricCard title="Calls attempted" value={metrics.calls_attempted.toLocaleString()} detail="Vidya Plivo call attempts" icon={PhoneOutgoing} />
                            <MetricCard title="Connected" value={metrics.calls_connected.toLocaleString()} detail="Calls answered by a parent" icon={Phone} />
                            <MetricCard title="Completed" value={metrics.calls_completed.toLocaleString()} detail="Connected calls that ended" icon={CheckCheck} />
                            <MetricCard title="Callback requests" value={metrics.callback_requests.toLocaleString()} detail="Explicit requests or parent wording" icon={PhoneCall} />
                            <MetricCard title="Unreachable" value={metrics.unreachable_numbers.toLocaleString()} detail="No answer, busy, or failed calls" icon={PhoneOff} />
                            <MetricCard title="Minutes consumed" value={formatMinutes(metrics.minutes_consumed)} detail="Plivo bill duration when available" icon={Clock3} />
                            <MetricCard title="Pending minutes" value={formatMinutes(metrics.pending_minutes)} detail={`${metrics.pending_calls} active call${metrics.pending_calls === 1 ? '' : 's'} in progress`} icon={Hourglass} />
                        </div>

                        <div className="grid gap-6 xl:grid-cols-[1.1fr_1fr]">
                            <Card>
                                <CardHeader>
                                    <CardTitle>Overall hostel satisfaction</CardTitle>
                                </CardHeader>
                                <CardContent className="grid gap-6 md:grid-cols-[0.8fr_1.2fr]">
                                    <div className="flex flex-col justify-center rounded-lg bg-muted/50 p-5">
                                        <span className="text-sm text-muted-foreground">Average score</span>
                                        <span className="mt-1 text-4xl font-bold">{dashboard.overall_satisfaction === null ? '—' : `${dashboard.overall_satisfaction.toFixed(1)} / 5`}</span>
                                        <span className="mt-2 text-sm text-muted-foreground">From {dashboard.overall_score_responses} scored call{dashboard.overall_score_responses === 1 ? '' : 's'}</span>
                                    </div>
                                    <div>
                                        <p className="mb-3 text-sm font-medium">Overall score distribution</p>
                                        <DistributionChart distribution={dashboard.score_distribution} />
                                        <p className="mt-3 text-xs text-muted-foreground">Each call is grouped by the mean of its captured 1–5 ratings, up to six, rounded to the nearest score.</p>
                                    </div>
                                </CardContent>
                            </Card>

                            <Card>
                                <CardHeader><CardTitle>Six hostel feedback areas</CardTitle></CardHeader>
                                <CardContent className="space-y-4">
                                    {dashboard.dimensions.map((dimension) => (
                                        <div key={dimension.key} className="space-y-2">
                                            <div className="flex items-center justify-between gap-3 text-sm">
                                                <span className="font-medium">{dimension.label}</span>
                                                <span className="text-muted-foreground">{dimension.average === null ? '—' : `${dimension.average.toFixed(1)} / 5`} · {dimension.responses} responses</span>
                                            </div>
                                            <ScoreBar average={dimension.average} />
                                        </div>
                                    ))}
                                </CardContent>
                            </Card>
                        </div>

                        <section aria-label="Parent feedback categories" className="space-y-3">
                            <h2 className="text-lg font-semibold">Parent feedback</h2>
                            <LbsFeedbackTabs categories={dashboard.feedback_categories} workflowId={dashboard.workflow_id} timezone={timezone} />
                        </section>

                        <div className="grid gap-6 xl:grid-cols-[1.25fr_0.75fr]">
                            <Card>
                                <CardHeader><CardTitle>Practical recommendations</CardTitle></CardHeader>
                                <CardContent className="space-y-3">
                                    {dashboard.recommendations.map((item) => (
                                        <div key={item.area} className="grid gap-1 rounded-md border p-3 sm:grid-cols-[12rem_1fr]">
                                            <div className="font-medium">{item.area}<div className="text-xs font-normal text-muted-foreground">Average: {item.average === null ? 'no score yet' : `${item.average.toFixed(1)} / 5`}</div></div>
                                            <p className="text-sm text-muted-foreground">{item.action}</p>
                                        </div>
                                    ))}
                                </CardContent>
                            </Card>
                            <Card>
                                <CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-4 w-4" />Class and hostel block</CardTitle></CardHeader>
                                <CardContent>
                                    {dashboard.breakdowns.length ? (
                                        <div className="overflow-x-auto rounded-md border">
                                            <Table>
                                                <TableHeader><TableRow><TableHead>Breakdown</TableHead><TableHead>Group</TableHead><TableHead className="text-right">Calls</TableHead><TableHead className="text-right">Average</TableHead></TableRow></TableHeader>
                                                <TableBody>{dashboard.breakdowns.map((item) => <TableRow key={`${item.type}-${item.group}`}><TableCell>{item.type}</TableCell><TableCell>{item.group}</TableCell><TableCell className="text-right">{item.calls}</TableCell><TableCell className="text-right">{item.average.toFixed(1)} / 5</TableCell></TableRow>)}</TableBody>
                                            </Table>
                                        </div>
                                    ) : <p className="text-sm text-muted-foreground">{dashboard.breakdown_notice}</p>}
                                </CardContent>
                            </Card>
                        </div>

                        <Card>
                            <CardHeader><CardTitle>Recent Vidya calls</CardTitle></CardHeader>
                            <CardContent>
                                <div className="overflow-x-auto rounded-md border">
                                    <Table>
                                        <TableHeader><TableRow><TableHead>Call</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Duration</TableHead><TableHead className="text-right">Scores</TableHead><TableHead className="text-right">Transcript</TableHead></TableRow></TableHeader>
                                        <TableBody>
                                            {dashboard.recent_calls.length ? dashboard.recent_calls.map((call) => (
                                                <TableRow key={call.run_id}>
                                                    <TableCell className="font-medium">#{call.run_id}</TableCell>
                                                    <TableCell className="whitespace-nowrap">{call.created_at ? formatDateTime(call.created_at, timezone) : '—'}</TableCell>
                                                    <TableCell><Badge variant={call.status === 'Completed' ? 'secondary' : 'outline'}>{call.status}</Badge></TableCell>
                                                    <TableCell className="text-right">{formatMinutes(call.duration_seconds / 60)}</TableCell>
                                                    <TableCell className="text-right">{call.score_count} / 6</TableCell>
                                                    <TableCell className="text-right">
                                                        {call.transcript_available ? <Button asChild variant="outline" size="sm"><Link href={`/workflow/${dashboard.workflow_id}/run/${call.run_id}`}><FileText className="mr-2 h-4 w-4" />Open transcript</Link></Button> : <span className="text-sm text-muted-foreground">Not available</span>}
                                                    </TableCell>
                                                </TableRow>
                                            )) : <TableRow><TableCell colSpan={6} className="h-24 text-center text-muted-foreground">No Plivo call attempts in this period.</TableCell></TableRow>}
                                        </TableBody>
                                    </Table>
                                </div>
                                <p className="mt-3 text-xs text-muted-foreground">Scores use extracted values where available; otherwise only clear 1–5 answers from the stored Hindi conversation are counted. Pending minutes include active calls only; no prepaid minute balance is stored in this report.</p>
                            </CardContent>
                        </Card>
                    </>
                ) : (
                    <Card className="p-6 text-center text-sm text-muted-foreground">No Vidya LBS data is available for this period.</Card>
                )}
            </section>
        </PageLayout>
    );
}
