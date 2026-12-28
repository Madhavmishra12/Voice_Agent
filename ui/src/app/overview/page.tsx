"use client";

import {
    ArrowUpRight,
    BarChart3,
    Bot,
    CalendarDays,
    CheckCircle2,
    Circle,
    Clock,
    MessageCircle,
    PartyPopper,
    PhoneCall,
    PhoneIncoming,
    PhoneMissed,
    PhoneOff,
    Plus,
    RefreshCw,
    Timer,
    TrendingUp,
    Users,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { client } from '@/client/client.gen';
import { CallsTrendChart, type DailyPoint } from '@/components/dashboard/CallsTrendChart';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { detailFromError } from '@/lib/apiError';
import { useAuth } from '@/lib/auth';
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

interface Dashboard {
    days: number;
    metrics: Metrics;
    previous_metrics: Metrics;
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

const QUICK_ACTIONS = [
    { title: 'Lead Management', description: 'Track leads, pipeline & follow-ups', href: '/crm', icon: Users },
    { title: 'WhatsApp Agent', description: 'Broadcasts and messaging campaigns', href: '/campaigns/channels?channel=whatsapp', icon: MessageCircle },
    { title: 'AI Voice Agent', description: 'Automated outbound & inbound calls', href: '/workflow', icon: Bot },
    { title: 'Analytics', description: 'Calls, outcomes & feedback insights', href: '/reports', icon: BarChart3 },
    { title: 'Call history', description: 'Recordings, transcripts & outcomes', href: '/usage', icon: PhoneCall },
    { title: 'Calendar', description: 'Follow-ups, callbacks & due dates', href: '/calendar', icon: CalendarDays },
];

const OUTCOME_STYLE: Record<RecentCall['outcome'], { label: string; className: string; icon: typeof CheckCircle2 }> = {
    connected: { label: 'Connected', className: 'border-success/30 bg-success/10 text-success', icon: CheckCircle2 },
    missed: { label: 'Missed', className: 'border-warning/40 bg-warning/10 text-warning', icon: PhoneMissed },
    failed: { label: 'Failed', className: 'border-destructive/40 bg-destructive/10 text-destructive', icon: PhoneOff },
    not_connected: { label: 'Not connected', className: 'border-border bg-raised text-muted-foreground', icon: Circle },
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

function delta(current: number | null, previous: number | null, invert = false) {
    if (current === null || previous === null || previous === 0) return null;
    const change = ((current - previous) / previous) * 100;
    if (!Number.isFinite(change) || Math.abs(change) < 0.5) return null;
    const good = invert ? change < 0 : change > 0;
    return { text: `${change > 0 ? '+' : ''}${Math.round(change)}%`, good };
}

function SectionLabel({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
                <span className="h-4 w-1 rounded-full bg-primary" />
                <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{title}</h2>
                {hint && <span className="text-sm text-secondary-foreground">{hint}</span>}
            </div>
            {children}
        </div>
    );
}

function MetricTile({ label, value, icon: Icon, sub, change }: {
    label: string;
    value: string;
    icon: typeof PhoneCall;
    sub?: string;
    change?: { text: string; good: boolean } | null;
}) {
    return (
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
                <span className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{label}</span>
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-raised text-primary">
                    <Icon className="h-4 w-4" />
                </span>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-bold tracking-tight text-foreground">{value}</span>
                {change && (
                    <span className={cn('text-xs font-medium', change.good ? 'text-success' : 'text-destructive')}>
                        {change.text}
                    </span>
                )}
            </div>
            {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
        </div>
    );
}

function SetupItem({ done, label, href, detail }: { done: boolean; label: string; href: string; detail: string }) {
    return (
        <Link
            href={href}
            className="flex items-start gap-3 rounded-xl border border-border bg-raised/50 p-3 transition-colors hover:bg-accent"
        >
            {done
                ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" />
                : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
            <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{label}</p>
                <p className="text-xs text-muted-foreground">{detail}</p>
            </div>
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
    const setup = data?.setup;
    const setupSteps = setup ? [
        { done: setup.model_configured, label: 'Connect an AI model', href: '/model-configurations', detail: 'LLM or realtime voice provider key' },
        { done: setup.telephony_configured, label: 'Add telephony', href: '/telephony-configurations', detail: 'Phone provider for real calls' },
        { done: setup.active_agents > 0, label: 'Create a voice agent', href: '/workflow/create', detail: `${setup.active_agents} active agent${setup.active_agents === 1 ? '' : 's'}` },
        { done: setup.campaigns_total > 0, label: 'Launch a campaign', href: '/campaigns', detail: `${setup.campaigns_total} campaign${setup.campaigns_total === 1 ? '' : 's'}, ${setup.campaigns_running} running` },
    ] : [];
    const setupDone = setupSteps.filter((step) => step.done).length;
    const maxOutcome = Math.max(1, ...(data?.outcomes.map((o) => o.count) ?? [1]));

    return (
        <PageShell>
            <div className="space-y-8">
                {welcome && (
                    <section className="space-y-4 rounded-2xl border border-success/25 bg-success/5 p-5 sm:p-6">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-start gap-3">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success"><PartyPopper className="h-5 w-5" /></span>
                                <div>
                                    <h2 className="text-lg font-semibold text-foreground">Your workspace is live</h2>
                                    <p className="text-sm leading-6 text-muted-foreground">Setup is complete and your first AI agent is ready. Here is what to do next.</p>
                                </div>
                            </div>
                            <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" onClick={() => { setWelcome(null); window.history.replaceState(null, '', '/overview'); }}>Dismiss</Button>
                        </div>
                        <div className="grid gap-3 md:grid-cols-3">
                            {[
                                welcome.agentId && { step: '1', title: 'Test your agent', text: 'Talk to it in the browser before any real calls.', href: `/workflow/${welcome.agentId}?onboarding=web_call`, cta: 'Start a test call' },
                                welcome.campaign
                                    ? { step: '2', title: 'Launch your campaign', text: 'Your uploaded leads are ready to call.', href: '/campaigns/new?onboarding=1', cta: 'Review campaign' }
                                    : { step: '2', title: 'Call a lead now', text: 'Use the Dialer to call one number with your agent.', href: '/dialer', cta: 'Open Dialer' },
                                { step: '3', title: 'Review your calls', text: 'Listen to recordings and read transcripts of every call.', href: '/usage', cta: 'Open call history' },
                            ].filter(Boolean).map((item, index) => {
                                const next = { ...(item as { step: string; title: string; text: string; href: string; cta: string }), step: String(index + 1) };
                                return (
                                    <Link key={next.step} href={next.href} className="group rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-raised">
                                        <span className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Step {next.step}</span>
                                        <p className="mt-1 font-semibold text-foreground">{next.title}</p>
                                        <p className="text-sm text-muted-foreground">{next.text}</p>
                                        <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary">{next.cta}<ArrowUpRight className="h-3.5 w-3.5" /></span>
                                    </Link>
                                );
                            })}
                        </div>
                    </section>
                )}

                {/* Hero */}
                <section className="relative overflow-hidden rounded-2xl border border-border bg-card p-6 sm:p-8">
                    <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-primary/10 blur-3xl" />
                    <div className="relative flex flex-wrap items-end justify-between gap-6">
                        <div className="max-w-2xl space-y-4">
                            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-raised px-3 py-1 text-xs font-bold uppercase tracking-[0.18em] text-primary">
                                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                                Welcome back
                            </span>
                            <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
                                {firstName ? <>Hey, <span className="text-primary">{firstName}</span></> : <>Hey <span className="text-primary">there</span></>}
                            </h1>
                            <p className="text-sm leading-6 text-muted-foreground sm:text-base">
                                Smarter outreach, better outcomes: leads, AI calling, campaigns and follow-ups in one place. Here is how your agents performed in the last {days} days.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                {setup && [
                                    { ok: setup.model_configured, text: 'AI model' },
                                    { ok: setup.telephony_configured, text: 'Telephony' },
                                    { ok: setup.active_agents > 0, text: `${setup.active_agents} agent${setup.active_agents === 1 ? '' : 's'} live` },
                                    { ok: setup.campaigns_running > 0, text: `${setup.campaigns_running} campaign${setup.campaigns_running === 1 ? '' : 's'} running` },
                                ].map((chip) => (
                                    <span key={chip.text} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-raised px-3 py-1 text-xs font-medium text-foreground">
                                        {chip.ok
                                            ? <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                                            : <Circle className="h-3.5 w-3.5 text-muted-foreground" />}
                                        {chip.text}
                                    </span>
                                ))}
                            </div>
                        </div>
                        <div className="flex gap-2">
                            <Button asChild>
                                <Link href="/workflow/create"><Plus className="mr-2 h-4 w-4" />New agent</Link>
                            </Button>
                            <Button asChild variant="outline" className="border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">
                                <Link href="/campaigns">Start campaign</Link>
                            </Button>
                        </div>
                    </div>
                </section>

                {/* Quick actions */}
                <section className="space-y-4">
                    <SectionLabel title="Quick actions" hint="What would you like to do today?" />
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {QUICK_ACTIONS.map(({ title, description, href, icon: Icon }) => (
                            <Link
                                key={href}
                                href={href}
                                className="group flex items-center gap-4 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-raised"
                            >
                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
                                    <Icon className="h-5 w-5" />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <p className="font-semibold text-foreground">{title}</p>
                                    <p className="truncate text-sm text-muted-foreground">{description}</p>
                                </div>
                                <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
                            </Link>
                        ))}
                    </div>
                </section>

                {/* Metrics */}
                <section className="space-y-4">
                    <SectionLabel title="Important metrics" hint={`Last ${days} days · all agents`}>
                        <div className="flex items-center gap-1 rounded-xl border border-border bg-card p-1">
                            {RANGES.map((range) => (
                                <button
                                    key={range}
                                    type="button"
                                    onClick={() => setDays(range)}
                                    className={cn(
                                        'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                                        days === range ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                                    )}
                                >
                                    {range}d
                                </button>
                            ))}
                            <button
                                type="button"
                                aria-label="Refresh"
                                onClick={() => void load(days)}
                                className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                            >
                                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
                            </button>
                        </div>
                    </SectionLabel>

                    {error && (
                        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">{error}</div>
                    )}

                    {loading && !data ? (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)}
                        </div>
                    ) : m && p && (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <MetricTile label="Calls made" value={String(m.total_calls)} icon={PhoneCall}
                                sub={`${m.outbound_calls} outbound · ${m.inbound_calls} inbound · ${m.web_calls} web`}
                                change={delta(m.total_calls, p.total_calls)} />
                            <MetricTile label="Connect rate" value={percent(m.connect_rate)} icon={TrendingUp}
                                sub={`${m.connected_calls} connected calls`}
                                change={delta(m.connect_rate, p.connect_rate)} />
                            <MetricTile label="Talk time" value={formatDuration(m.total_talk_time_seconds)} icon={Clock}
                                sub="Across connected calls"
                                change={delta(m.total_talk_time_seconds, p.total_talk_time_seconds)} />
                            <MetricTile label="Avg. call length" value={m.average_duration_seconds ? formatDuration(m.average_duration_seconds) : '—'} icon={Timer}
                                sub="Per connected call" />
                            <MetricTile label="Missed calls" value={String(m.missed_calls)} icon={PhoneMissed}
                                sub="No answer, busy or rejected"
                                change={delta(m.missed_calls, p.missed_calls, true)} />
                            <MetricTile label="Failed calls" value={String(m.failed_calls)} icon={PhoneOff}
                                sub="Errors during the call"
                                change={delta(m.failed_calls, p.failed_calls, true)} />
                            <MetricTile label="Leads" value={String(setup?.crm_contacts ?? 0)} icon={Users}
                                sub={`${setup?.open_tasks ?? 0} open follow-up${setup?.open_tasks === 1 ? '' : 's'}`} />
                            <MetricTile label="Active agents" value={String(setup?.active_agents ?? 0)} icon={Bot}
                                sub="Voice agents ready to call" />
                        </div>
                    )}
                </section>

                {data && (
                    <>
                        {/* Trend + outcomes */}
                        <section className="grid gap-4 lg:grid-cols-3">
                            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6 lg:col-span-2">
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <h3 className="text-lg font-semibold text-foreground">Calls per day</h3>
                                        <p className="text-sm text-muted-foreground">All agents, {timezone}</p>
                                    </div>
                                    <PhoneIncoming className="h-5 w-5 text-primary" />
                                </div>
                                {data.metrics.total_calls > 0
                                    ? <CallsTrendChart data={data.daily} />
                                    : <div className="flex h-64 items-center justify-center rounded-xl bg-raised/50 text-sm text-muted-foreground">No calls in this period yet.</div>}
                            </div>

                            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
                                <div>
                                    <h3 className="text-lg font-semibold text-foreground">Call outcomes</h3>
                                    <p className="text-sm text-muted-foreground">How calls ended</p>
                                </div>
                                {data.outcomes.length === 0
                                    ? <p className="text-sm text-muted-foreground">No calls yet.</p>
                                    : (
                                        <ul className="space-y-3">
                                            {data.outcomes.map((o) => (
                                                <li key={o.label} className="space-y-1.5">
                                                    <div className="flex justify-between text-sm">
                                                        <span className="text-secondary-foreground">{o.label.replace(/[_-]/g, ' ')}</span>
                                                        <span className="font-medium text-foreground">{o.count}</span>
                                                    </div>
                                                    <div className="h-2 rounded-full bg-raised">
                                                        <div className="h-2 rounded-full bg-primary" style={{ width: `${(o.count / maxOutcome) * 100}%` }} />
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                            </div>
                        </section>

                        {/* Agents */}
                        <section className="space-y-4">
                            <SectionLabel title="Your voice agents" hint="Performance per workflow">
                                <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                                    <Link href="/workflow">View all<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link>
                                </Button>
                            </SectionLabel>
                            {data.agents.length === 0 ? (
                                <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-card p-6">
                                    <p className="text-sm text-muted-foreground">You have no active voice agents yet.</p>
                                    <Button asChild><Link href="/workflow/create"><Plus className="mr-2 h-4 w-4" />Create your first agent</Link></Button>
                                </div>
                            ) : (
                                <div className="overflow-x-auto rounded-2xl border border-border bg-card">
                                    <table className="w-full min-w-[640px] text-sm">
                                        <thead>
                                            <tr className="border-b border-border text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                                                <th className="px-5 py-3 font-semibold">Agent</th>
                                                <th className="px-5 py-3 text-right font-semibold">Calls</th>
                                                <th className="px-5 py-3 font-semibold">Connect rate</th>
                                                <th className="px-5 py-3 text-right font-semibold">Talk time</th>
                                                <th className="px-5 py-3 font-semibold">Last call</th>
                                                <th className="px-5 py-3" />
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.agents.map((agent) => (
                                                <tr key={agent.workflow_id} className="border-b border-border/60 last:border-0 hover:bg-raised/50">
                                                    <td className="px-5 py-3">
                                                        <div className="flex items-center gap-3">
                                                            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-primary"><Bot className="h-4 w-4" /></span>
                                                            <span className="font-medium text-foreground">{agent.name}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-5 py-3 text-right font-medium text-foreground">{agent.calls}</td>
                                                    <td className="px-5 py-3">
                                                        <div className="flex items-center gap-2">
                                                            <div className="h-1.5 w-20 rounded-full bg-raised">
                                                                <div className="h-1.5 rounded-full bg-success" style={{ width: `${agent.connect_rate ?? 0}%` }} />
                                                            </div>
                                                            <span className="text-secondary-foreground">{percent(agent.connect_rate)}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-5 py-3 text-right text-secondary-foreground">{formatDuration(agent.talk_time_seconds)}</td>
                                                    <td className="px-5 py-3 text-muted-foreground">{agent.last_call_at ? formatDateTime(agent.last_call_at, timezone) : 'No calls'}</td>
                                                    <td className="px-5 py-3 text-right">
                                                        <div className="flex justify-end gap-1">
                                                            <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                                                                <Link href={`/workflow/${agent.workflow_id}/runs`}>Calls</Link>
                                                            </Button>
                                                            <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                                                                <Link href={`/workflow/${agent.workflow_id}`}>Edit</Link>
                                                            </Button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>

                        {/* Recent calls + setup */}
                        <section className="grid gap-4 lg:grid-cols-3">
                            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6 lg:col-span-2">
                                <div className="flex items-center justify-between gap-3">
                                    <h3 className="text-lg font-semibold text-foreground">Recent calls</h3>
                                    <Button asChild variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent hover:text-accent-foreground">
                                        <Link href="/usage">All calls<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Link>
                                    </Button>
                                </div>
                                {data.recent_calls.length === 0 ? (
                                    <p className="text-sm text-muted-foreground">No calls in this period yet.</p>
                                ) : (
                                    <ul className="divide-y divide-border/60">
                                        {data.recent_calls.map((call) => {
                                            const style = OUTCOME_STYLE[call.outcome];
                                            const Icon = style.icon;
                                            return (
                                                <li key={call.run_id}>
                                                    <Link href={`/workflow/${call.workflow_id}/run/${call.run_id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-raised/50">
                                                        <div className="min-w-0 flex-1">
                                                            <p className="truncate font-medium text-foreground">{call.agent_name} <span className="text-muted-foreground">#{call.run_id}</span></p>
                                                            <p className="text-xs text-muted-foreground">{formatDateTime(call.created_at, timezone)} · {call.direction}{call.disposition ? ` · ${call.disposition.replace(/[_-]/g, ' ')}` : ''}</p>
                                                        </div>
                                                        <span className="text-sm text-secondary-foreground">{call.duration_seconds ? formatDuration(call.duration_seconds) : '—'}</span>
                                                        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium', style.className)}>
                                                            <Icon className="h-3 w-3" />{style.label}
                                                        </span>
                                                    </Link>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </div>

                            <div className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
                                <div>
                                    <h3 className="text-lg font-semibold text-foreground">Setup checklist</h3>
                                    <p className="text-sm text-muted-foreground">{setupDone} of {setupSteps.length} complete</p>
                                </div>
                                <div className="h-1.5 rounded-full bg-raised">
                                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(setupDone / Math.max(1, setupSteps.length)) * 100}%` }} />
                                </div>
                                <div className="space-y-2">
                                    {setupSteps.map((step) => <SetupItem key={step.label} {...step} />)}
                                </div>
                            </div>
                        </section>
                    </>
                )}
            </div>
        </PageShell>
    );
}
