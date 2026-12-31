"use client";

import { ArrowRight, CheckCircle2, Circle, Plus, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { client } from '@/client/client.gen';
import { ActivityChart, type ActivityMetric, type DailyPoint } from '@/components/dashboard/ActivityChart';
import { change, KpiCard } from '@/components/dashboard/KpiCard';
import { TodayPanel } from '@/components/dashboard/TodayPanel';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { detailFromError } from '@/lib/apiError';
import { useAuth } from '@/lib/auth';
import { formatMoney } from '@/lib/businessApi';
import { formatDateTime, getLocalTimezone } from '@/lib/dateTime';
import { greetingName } from '@/lib/greeting';
import { cn } from '@/lib/utils';

interface Metrics {
    total_calls: number;
    connected_calls: number;
    missed_calls: number;
    failed_calls: number;
    not_connected_calls: number;
    connect_rate: number | null;
    total_talk_time_seconds: number;
    average_duration_seconds: number | null;
    inbound_calls: number;
    outbound_calls: number;
    web_calls: number;
}

interface AgentRow {
    workflow_id: number;
    name: string;
    calls: number;
    connected: number;
    failed: number;
    talk_time_seconds: number;
    connect_rate: number | null;
    last_call_at: string | null;
}

interface RecentCall {
    run_id: number;
    workflow_id: number;
    agent_name: string;
    created_at: string;
    direction: string;
    outcome: 'connected' | 'missed' | 'failed' | 'not_connected';
    disposition: string | null;
    duration_seconds: number | null;
}

interface Business {
    orders: number;
    revenue: number;
    average_order_value: number | null;
    currency: string;
    new_leads: number;
}

interface Dashboard {
    days: number;
    metrics: Metrics;
    previous_metrics: Metrics;
    business: Business;
    previous_business: Business;
    daily: DailyPoint[];
    agents: AgentRow[];
    outcomes: { label: string; count: number }[];
    recent_calls: RecentCall[];
    setup: {
        model_configured: boolean;
        telephony_configured: boolean;
        active_agents: number;
        campaigns_total: number;
        campaigns_running: number;
        crm_contacts: number;
        has_documents: boolean;
        revenue_collected: number;
        revenue_outstanding: number;
        currency: string;
        open_tasks: number;
        active_automations: number;
    };
}

const RANGES = [7, 30, 90] as const;

const CHART_METRICS: { id: ActivityMetric; label: string }[] = [
    { id: 'revenue', label: 'Sales' },
    { id: 'orders', label: 'Orders' },
    { id: 'calls', label: 'Calls' },
    { id: 'leads', label: 'Leads' },
];

const OUTCOME_STYLE: Record<RecentCall['outcome'], { label: string; dot: string }> = {
    connected: { label: 'Connected', dot: 'bg-success' },
    missed: { label: 'Missed', dot: 'bg-warning' },
    failed: { label: 'Failed', dot: 'bg-destructive' },
    not_connected: { label: 'Not connected', dot: 'bg-muted-foreground/60' },
};

function formatDuration(seconds: number | null | undefined) {
    if (!seconds) return '0s';
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
}

function percent(value: number | null | undefined) {
    return value === null || value === undefined ? '—' : `${value}%`;
}

function greeting() {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

function Section({ title, hint, action, children, className }: {
    title: string;
    hint?: string;
    action?: ReactNode;
    children: ReactNode;
    className?: string;
}) {
    return (
        <section className={cn('space-y-3', className)}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-foreground">
                    {title}
                    {hint && <span className="ml-2 text-sm font-normal text-muted-foreground">{hint}</span>}
                </h2>
                {action}
            </div>
            {children}
        </section>
    );
}

function ViewAll({ href, children }: { href: string; children: ReactNode }) {
    return (
        <Link href={href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            {children}<ArrowRight className="h-3.5 w-3.5" />
        </Link>
    );
}

export default function OverviewPage() {
    const { user, loading: authLoading } = useAuth();
    const [days, setDays] = useState<number>(30);
    const [data, setData] = useState<Dashboard | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const timezone = getLocalTimezone();
    const [welcome, setWelcome] = useState<{ agentId: number | null; campaign: boolean } | null>(null);
    const [setupHidden, setSetupHidden] = useState(true);
    useEffect(() => { setSetupHidden(localStorage.getItem('fcoused-hide-setup') === '1'); }, []);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get('welcome') !== '1') return;
        const agent = Number(params.get('agent'));
        setWelcome({
            agentId: Number.isFinite(agent) && agent > 0 ? agent : null,
            campaign: Boolean(sessionStorage.getItem('fcoused-onboarding-campaign')),
        });
    }, []);

    const load = useCallback(async (range: number) => {
        setLoading(true);
        setError(null);
        try {
            const response = await client.get<{ 200: Dashboard }, { 400: unknown; 422: unknown }>({
                url: '/api/v1/organizations/reports/dashboard',
                query: { days: range, timezone },
            });
            if (response.error) {
                setError(detailFromError(response.error, 'Failed to load dashboard'));
                return;
            }
            setData(response.data ?? null);
        } catch {
            setError('Failed to load dashboard');
        } finally {
            setLoading(false);
        }
    }, [timezone]);

    useEffect(() => {
        if (authLoading || !user) return;
        void load(days);
    }, [authLoading, user, days, load]);

    const [accountName, setAccountName] = useState<string | null>(null);
    useEffect(() => {
        if (authLoading || !user) return;
        // The sign-in cookie can predate a name change; the account is the source of truth.
        void client.get<{ 200: { name?: string | null } }, unknown, false>({ url: '/api/v1/auth/me' })
            .then((res) => { if (!res.error) setAccountName(res.data?.name ?? null); })
            .catch(() => undefined);
    }, [authLoading, user]);
    const firstName = greetingName({
        ...(user as { displayName?: string | null; name?: string | null; email?: string | null } | null),
        name: accountName ?? (user as { name?: string | null } | null)?.name,
    });
    const m = data?.metrics;
    const p = data?.previous_metrics;
    const b = data?.business;
    const pb = data?.previous_business;
    const [metric, setMetric] = useState<ActivityMetric>('revenue');
    const money = (value: number) => formatMoney(value, b?.currency ?? 'INR').replace(/\.00$/, '');
    const periodLabel = `${days} days`;
    const chartEmpty = !data || data.daily.every((d) =>
        metric === 'calls' ? d.calls === 0 : metric === 'revenue' ? d.revenue === 0 : metric === 'orders' ? d.orders === 0 : d.leads === 0);
    const setup = data?.setup;
    const setupSteps = setup ? [
        { done: setup.model_configured, label: 'Connect an AI model', href: '/model-configurations', detail: 'LLM or realtime voice provider key' },
        { done: setup.telephony_configured, label: 'Add telephony', href: '/telephony-configurations', detail: 'Phone provider for real calls' },
        { done: setup.active_agents > 0, label: 'Create a voice agent', href: '/workflow/create', detail: `${setup.active_agents} active agent${setup.active_agents === 1 ? '' : 's'}` },
        { done: setup.campaigns_total > 0, label: 'Launch a campaign', href: '/campaigns', detail: `${setup.campaigns_total} campaign${setup.campaigns_total === 1 ? '' : 's'}, ${setup.campaigns_running} running` },
    ] : [];
    const setupDone = setupSteps.filter((step) => step.done).length;
    const maxOutcome = Math.max(1, ...(data?.outcomes.map((o) => o.count) ?? [1]));

    const hideSetup = () => {
        localStorage.setItem('fcoused-hide-setup', '1');
        setSetupHidden(true);
    };
    const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

    return (
        <PageShell>
            <div className="space-y-6">
                {welcome && (
                    <section className="rounded-md border border-success/30 bg-success/5 p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="text-base font-semibold text-foreground">Your workspace is live</h2>
                                <p className="mt-0.5 text-sm text-muted-foreground">Setup is complete and your first AI agent is ready. Here is what to do next.</p>
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => { setWelcome(null); window.history.replaceState(null, '', '/overview'); }}>Dismiss</Button>
                        </div>
                        <ol className="mt-4 grid gap-x-6 gap-y-3 md:grid-cols-3">
                            {[
                                welcome.agentId && { title: 'Test your agent', text: 'Talk to it in the browser before any real calls.', href: `/workflow/${welcome.agentId}?onboarding=web_call`, cta: 'Start a test call' },
                                welcome.campaign
                                    ? { title: 'Launch your campaign', text: 'Your uploaded leads are ready to call.', href: '/campaigns/new?onboarding=1', cta: 'Review campaign' }
                                    : { title: 'Call a lead now', text: 'Use the Dialer to call one number with your agent.', href: '/dialer', cta: 'Open Dialer' },
                                { title: 'Review your calls', text: 'Listen to recordings and read transcripts of every call.', href: '/usage', cta: 'Open call history' },
                            ].filter(Boolean).map((item, index) => {
                                const next = item as { title: string; text: string; href: string; cta: string };
                                return (
                                    <li key={next.title} className="border-l border-success/30 pl-4">
                                        <p className="text-sm font-medium text-foreground">{index + 1}. {next.title}</p>
                                        <p className="text-sm text-muted-foreground">{next.text}</p>
                                        <Link href={next.href} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">{next.cta}<ArrowRight className="h-3.5 w-3.5" /></Link>
                                    </li>
                                );
                            })}
                        </ol>
                    </section>
                )}

                <header className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <p className="text-sm text-muted-foreground">{today}</p>
                        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">
                            {greeting()}{firstName ? `, ${firstName}` : ''}
                        </h1>
                    </div>
                    <div className="flex items-center gap-2">
                        <div role="group" aria-label="Period" className="flex items-center rounded-md border border-border p-0.5">
                            {RANGES.map((range) => (
                                <button key={range} type="button" aria-pressed={days === range} onClick={() => setDays(range)}
                                    className={cn('rounded-[5px] px-2.5 py-1 text-xs font-medium tabular-nums transition-colors',
                                        days === range ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                                    {range} days
                                </button>
                            ))}
                        </div>
                        <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => void load(days)}>
                            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
                        </Button>
                        <Button asChild><Link href="/workflow/create"><Plus className="h-4 w-4" />New agent</Link></Button>
                    </div>
                </header>

                {setup && !setupHidden && setupDone < setupSteps.length && (
                    <section className="rounded-md border border-border bg-card px-5 py-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h2 className="text-sm font-medium text-foreground">Finish setting up <span className="ml-1 font-normal text-muted-foreground">{setupDone} of {setupSteps.length} done</span></h2>
                            <button type="button" onClick={hideSetup} className="text-xs text-muted-foreground hover:text-foreground">Hide</button>
                        </div>
                        <ul className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                            {setupSteps.map((step) => (
                                <li key={step.label}>
                                    <Link href={step.href} className="group flex items-start gap-2 text-sm">
                                        {step.done
                                            ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                                            : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                                        <span>
                                            <span className={cn('font-medium', step.done ? 'text-muted-foreground line-through decoration-border' : 'text-foreground group-hover:underline')}>{step.label}</span>
                                            <span className="block text-xs text-muted-foreground">{step.detail}</span>
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}

                {error && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">{error}</div>}

                {/* 1. Headline numbers: four equal cards, each against the previous period. */}
                <section aria-label="Headline numbers" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
                    {!data || !b || !pb || !m || !p ? (
                        [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[148px] rounded-md" />)
                    ) : (
                        <>
                            <KpiCard label="Sales" value={money(b.revenue)} href="/orders" periodLabel={periodLabel}
                                delta={change(b.revenue, pb.revenue)}
                                sub={b.average_order_value ? `${money(b.average_order_value)} per order` : undefined}
                                trend={data.daily.map((d) => d.revenue)} />
                            <KpiCard label="Orders" value={String(b.orders)} href="/orders" periodLabel={periodLabel}
                                delta={change(b.orders, pb.orders)}
                                trend={data.daily.map((d) => d.orders)} />
                            <KpiCard label="Calls answered" value={`${m.connected_calls} of ${m.total_calls}`} href="/usage" periodLabel={periodLabel}
                                delta={change(m.connected_calls, p.connected_calls)}
                                sub={m.connect_rate !== null ? `${m.connect_rate}%` : undefined}
                                trend={data.daily.map((d) => d.calls)} />
                            <KpiCard label="New leads" value={String(b.new_leads)} href="/crm" periodLabel={periodLabel}
                                delta={change(b.new_leads, pb.new_leads)}
                                sub={`${setup?.crm_contacts ?? 0} in total`}
                                trend={data.daily.map((d) => d.leads)} />
                        </>
                    )}
                </section>

                {/* 2. What needs a person today. */}
                <TodayPanel failedCalls={m ? m.failed_calls + m.missed_calls : null} days={days} />

                {data && m && (
                    <>
                        {/* 3. Trend (8 of 12 columns) beside call quality; both panels share one height. */}
                        <div className="grid gap-6 lg:grid-cols-3">
                            <Section title="Activity" hint={`per day, last ${days} days`} className="lg:col-span-2"
                                action={
                                    <div role="group" aria-label="Chart" className="flex items-center rounded-md border border-border p-0.5">
                                        {CHART_METRICS.map((item) => (
                                            <button key={item.id} type="button" aria-pressed={metric === item.id} onClick={() => setMetric(item.id)}
                                                className={cn('rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors',
                                                    metric === item.id ? 'bg-raised text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                                                {item.label}
                                            </button>
                                        ))}
                                    </div>
                                }>
                                <div className="h-[372px] rounded-md border border-border bg-card p-4">
                                    {chartEmpty
                                        ? <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Nothing in this period yet.</div>
                                        : <ActivityChart data={data.daily} metric={metric} money={money} />}
                                </div>
                            </Section>

                            <Section title="Call quality" action={<ViewAll href="/reports">Reports</ViewAll>}>
                                <div className="flex h-[372px] flex-col rounded-md border border-border bg-card">
                                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-t-md border-b border-border bg-border">
                                        {[
                                            ['Connect rate', percent(m.connect_rate)],
                                            ['Talk time', formatDuration(m.total_talk_time_seconds)],
                                            ['Avg. call', m.average_duration_seconds ? formatDuration(m.average_duration_seconds) : '—'],
                                            ['Missed or failed', String(m.missed_calls + m.failed_calls)],
                                        ].map(([label, value]) => (
                                            <div key={label} className="bg-card px-4 py-3">
                                                <dt className="text-xs text-muted-foreground">{label}</dt>
                                                <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{value}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                                        <p className="mb-2 text-xs text-muted-foreground">How calls ended</p>
                                        {data.outcomes.length === 0
                                            ? <p className="text-sm text-muted-foreground">No calls yet.</p>
                                            : (
                                                <ul className="space-y-2">
                                                    {data.outcomes.slice(0, 5).map((o) => (
                                                        <li key={o.label} className="space-y-1">
                                                            <div className="flex justify-between gap-3 text-sm">
                                                                <span className="truncate capitalize text-secondary-foreground">{o.label.replace(/[_-]/g, ' ').toLowerCase()}</span>
                                                                <span className="font-medium tabular-nums text-foreground">{o.count}</span>
                                                            </div>
                                                            <div className="h-1.5 rounded-sm bg-raised">
                                                                <div className="h-1.5 rounded-sm bg-chart-1" style={{ width: `${(o.count / maxOutcome) * 100}%` }} />
                                                            </div>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                    </div>
                                    <p className="border-t border-border px-4 py-2 text-xs tabular-nums text-muted-foreground">
                                        {m.inbound_calls} inbound · {m.outbound_calls} outbound · {m.web_calls} web
                                    </p>
                                </div>
                            </Section>
                        </div>

                        {/* 4. Latest calls beside the agents and the rest of the workspace; equal heights. */}
                        <div className="grid gap-6 lg:grid-cols-3">
                            <Section title="Recent calls" action={<ViewAll href="/usage">All calls</ViewAll>} className="lg:col-span-2">
                                <div className="h-[372px] overflow-y-auto rounded-md border border-border bg-card">
                                    {data.recent_calls.length === 0 ? (
                                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No calls in this period yet.</div>
                                    ) : (
                                        <ul className="divide-y divide-border/70">
                                            {data.recent_calls.map((call) => {
                                                const style = OUTCOME_STYLE[call.outcome];
                                                return (
                                                    <li key={call.run_id}>
                                                        <Link href={`/workflow/${call.workflow_id}/run/${call.run_id}`} className="flex h-[46px] items-center gap-4 px-4 transition-colors hover:bg-raised/60">
                                                            <div className="min-w-0 flex-1">
                                                                <p className="truncate text-sm font-medium text-foreground">{call.agent_name} <span className="font-mono text-xs font-normal text-muted-foreground">#{call.run_id}</span></p>
                                                                <p className="truncate text-xs text-muted-foreground">{formatDateTime(call.created_at, timezone)} · {call.direction}{call.disposition ? ` · ${call.disposition.replace(/[_-]/g, ' ').toLowerCase()}` : ''}</p>
                                                            </div>
                                                            <span className="hidden w-16 text-right text-sm tabular-nums text-secondary-foreground sm:block">{call.duration_seconds ? formatDuration(call.duration_seconds) : '—'}</span>
                                                            <span className="flex w-28 items-center gap-2 text-sm text-secondary-foreground">
                                                                <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', style.dot)} />{style.label}
                                                            </span>
                                                        </Link>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                                </div>
                            </Section>

                            <Section title="Your workspace" action={<ViewAll href="/workflow">All agents</ViewAll>}>
                                <div className="flex h-[372px] flex-col rounded-md border border-border bg-card">
                                    <div className="min-h-0 flex-1 overflow-y-auto">
                                        {data.agents.length === 0 ? (
                                            <div className="space-y-3 p-4">
                                                <p className="text-sm text-muted-foreground">You have no active voice agents yet.</p>
                                                <Button asChild size="sm"><Link href="/workflow/create"><Plus className="h-4 w-4" />Create your first agent</Link></Button>
                                            </div>
                                        ) : (
                                            <ul className="divide-y divide-border/70">
                                                {data.agents.map((agent) => (
                                                    <li key={agent.workflow_id} className="px-4 py-3">
                                                        <div className="flex items-baseline justify-between gap-3">
                                                            <Link href={`/workflow/${agent.workflow_id}`} className="truncate text-sm font-medium text-foreground hover:underline">{agent.name}</Link>
                                                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{agent.calls} calls</span>
                                                        </div>
                                                        <div className="mt-2 h-1.5 rounded-sm bg-raised" title={`${percent(agent.connect_rate)} connected`}>
                                                            <div className="h-1.5 rounded-sm bg-success" style={{ width: `${agent.connect_rate ?? 0}%` }} />
                                                        </div>
                                                        <p className="mt-1.5 text-xs tabular-nums text-muted-foreground">
                                                            {percent(agent.connect_rate)} connected · {formatDuration(agent.talk_time_seconds)} talk · last {agent.last_call_at ? formatDateTime(agent.last_call_at, timezone) : 'never'}
                                                        </p>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-b-md border-t border-border bg-border">
                                        {[
                                            ['Leads', setup?.crm_contacts ?? 0, '/crm'],
                                            ['Open follow-ups', setup?.open_tasks ?? 0, '/calendar'],
                                            ['Campaigns running', setup?.campaigns_running ?? 0, '/campaigns'],
                                            ['Automations on', setup?.active_automations ?? 0, '/automation'],
                                        ].map(([label, value, href]) => (
                                            <Link key={label as string} href={href as string} className="bg-card px-4 py-2.5 transition-colors hover:bg-raised/60">
                                                <dt className="text-xs text-muted-foreground">{label}</dt>
                                                <dd className="text-base font-semibold tabular-nums text-foreground">{value}</dd>
                                            </Link>
                                        ))}
                                    </dl>
                                </div>
                            </Section>
                        </div>
                    </>
                )}
            </div>
        </PageShell>
    );
}
