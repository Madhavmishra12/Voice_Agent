"use client";

import {
    ArrowDown,
    ArrowUp,
    Bot,
    Brain,
    CheckCircle2,
    ClipboardList,
    Clock,
    FlaskConical,
    GitBranch,
    Globe,
    Loader2,
    Pencil,
    PhoneCall,
    Play,
    Plus,
    Radio,
    StickyNote,
    Trash2,
    UserPlus,
    Users,
    Workflow,
    XCircle,
    Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { crmApi,type CRMContact } from "@/components/crm/crmApi";
import { PageLayout } from "@/components/layout/PageLayout";
import { ListEmpty, ListTable, ListToolbar, StatTiles, StatusPill } from "@/components/list-page/ListPage";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import {
    type Automation,
    type AutomationInput,
    type AutomationRun,
    automationsApi,
    type AutomationStep,
    dialerApi,
    type DialerCall,
    type StepType,
    type TriggerId,
} from "@/lib/businessApi";
import { formatDateTime } from "@/lib/dateTime";
import { cn } from "@/lib/utils";

const FIELD = "h-10 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const SELECT = "h-10 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground";

const TRIGGERS: Record<TriggerId, { label: string; icon: typeof Zap }> = {
    call_completed: { label: "A call finishes", icon: PhoneCall },
    lead_created: { label: "A new lead is added", icon: UserPlus },
    lead_stage_changed: { label: "A lead moves to a stage", icon: GitBranch },
    document_status_changed: { label: "A quote or invoice changes status", icon: ClipboardList },
};

const STEPS: Record<StepType, { label: string; hint: string; icon: typeof Zap; defaults: Record<string, unknown> }> = {
    ai_decision: { label: "AI decision", hint: "Ask your LLM a yes/no question about the call; stop on no", icon: Brain, defaults: { question: "Did the caller show interest in buying?" } },
    update_lead_stage: { label: "Move lead to stage", hint: "Update the matching CRM lead", icon: GitBranch, defaults: { stage: "" } },
    create_lead: { label: "Create lead", hint: "Add the caller to the CRM if new", icon: UserPlus, defaults: { stage: "New", name: "{{name}}" } },
    create_task: { label: "Create follow-up task", hint: "Shows on the Calendar", icon: ClipboardList, defaults: { title: "Follow up with {{name}}", due_in_hours: 24, priority: "medium" } },
    add_note: { label: "Add note to lead", hint: "Append text to the lead's notes", icon: StickyNote, defaults: { text: "Call outcome: {{disposition}}" } },
    start_ai_call: { label: "Start AI call", hint: "Call the lead with one of your agents", icon: PhoneCall, defaults: { workflow_id: null } },
    wait: { label: "Wait", hint: "Pause before the next step", icon: Clock, defaults: { minutes: 60 } },
    send_webhook: { label: "Send webhook", hint: "POST the event to another app", icon: Globe, defaults: { url: "https://" } },
};

const TEMPLATES: { name: string; description: string; input: AutomationInput }[] = [
    {
        name: "Qualify interested callers",
        description: "After a connected call, the AI checks the transcript for buying interest, then qualifies the lead and books a follow-up.",
        input: {
            name: "Qualify interested callers",
            description: "",
            trigger: "call_completed",
            conditions: { outcomes: ["connected"] },
            is_active: true,
            steps: [
                { type: "ai_decision", question: "Did the caller show interest in buying or ask for a follow-up?" },
                { type: "create_lead", stage: "New", name: "{{name}}" },
                { type: "update_lead_stage", stage: "Qualified" },
                { type: "create_task", title: "Call {{name}} back – interested", due_in_hours: 4, priority: "high" },
            ],
        },
    },
    {
        name: "Retry missed calls",
        description: "When a call is not answered, wait two hours and let the AI agent call again.",
        input: {
            name: "Retry missed calls",
            description: "",
            trigger: "call_completed",
            conditions: { outcomes: ["missed"] },
            is_active: true,
            steps: [
                { type: "wait", minutes: 120 },
                { type: "start_ai_call", workflow_id: null },
            ],
        },
    },
    {
        name: "Instant call for new leads",
        description: "Every new lead gets a welcome call from your AI agent within a minute, and a note is logged.",
        input: {
            name: "Instant call for new leads",
            description: "",
            trigger: "lead_created",
            conditions: {},
            is_active: true,
            steps: [
                { type: "wait", minutes: 1 },
                { type: "start_ai_call", workflow_id: null },
                { type: "add_note", text: "Welcome call started by automation" },
            ],
        },
    },
    {
        name: "Paid invoice → Won",
        description: "When an invoice is paid, move the lead to Won and schedule an onboarding task.",
        input: {
            name: "Paid invoice → Won",
            description: "",
            trigger: "document_status_changed",
            conditions: { kind: "invoice", status: "paid" },
            is_active: true,
            steps: [
                { type: "update_lead_stage", stage: "Won" },
                { type: "create_task", title: "Onboard {{name}} ({{number}})", due_in_hours: 24, priority: "medium" },
            ],
        },
    },
];

const RUN_STYLE: Record<AutomationRun["status"], string> = {
    completed: "border-success/30 bg-success/10 text-success",
    running: "border-primary/30 bg-primary/10 text-primary",
    waiting: "border-primary/30 bg-primary/10 text-primary",
    stopped: "border-border bg-raised text-muted-foreground",
    failed: "border-destructive/40 bg-destructive/10 text-destructive",
};

type ListTabKey = "all" | "live" | "paused" | "draft";
type SortKey = "recent" | "name" | "runs";

function statusOf(a: Automation): Exclude<ListTabKey, "all"> {
    if (a.is_active) return "live";
    return a.run_count > 0 ? "paused" : "draft";
}

const STATUS_LABEL = { live: "Live", paused: "Paused", draft: "Draft" } as const;

/** What an automation touches, from its steps. */
function channelsOf(a: Automation): string[] {
    const found = new Set<string>();
    for (const step of a.steps) {
        if (step.type === "start_ai_call") found.add("Voice call");
        else if (step.type === "send_webhook") found.add("Webhook");
        else if (step.type === "create_task") found.add("Tasks");
        else if (step.type === "ai_decision") found.add("AI decision");
        else if (step.type !== "wait") found.add("CRM");
    }
    return [...found];
}

const modifiedAt = (a: Automation) => a.updated_at ?? a.last_run_at ?? a.created_at ?? "";

const TABLE_COLUMNS = "minmax(220px,2.2fr) 110px minmax(180px,1.6fr) 70px 150px 70px 120px";

function blankInput(): AutomationInput {
    return { name: "", description: "", trigger: "call_completed", conditions: {}, steps: [{ type: "create_task", ...STEPS.create_task.defaults }], is_active: true };
}

export default function AgenticAIPage() {
    const { user, loading: authLoading, getAccessToken } = useAuth();
    const [automations, setAutomations] = useState<Automation[]>([]);
    const [runs, setRuns] = useState<AutomationRun[]>([]);
    const [agents, setAgents] = useState<{ id: number; name: string }[]>([]);
    const [stages, setStages] = useState<string[]>([]);
    const [contacts, setContacts] = useState<CRMContact[]>([]);
    const [calls, setCalls] = useState<DialerCall[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<{ id: number | null; input: AutomationInput } | null>(null);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState<Automation | null>(null);
    const [testTarget, setTestTarget] = useState("");
    const [summary, setSummary] = useState({ total_runs: 0, leads_reached: 0, running_now: 0 });
    const [search, setSearch] = useState("");
    const [tab, setTab] = useState<ListTabKey>("all");
    const [sort, setSort] = useState<SortKey>("recent");
    const [choosing, setChoosing] = useState(false);

    const load = useCallback(async () => {
        setError(null);
        try {
            const [list, runList, totals] = await Promise.all([automationsApi.list(), automationsApi.runs(), automationsApi.summary()]);
            setAutomations(list);
            setRuns(runList);
            setSummary(totals);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load automations.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (authLoading || !user) return;
        void load();
        void dialerApi.options().then((o) => setAgents(o.agents)).catch(() => setAgents([]));
        void dialerApi.history(20).then((h) => setCalls(h.calls)).catch(() => setCalls([]));
        void crmApi.listContacts(getAccessToken, { limit: 200 }).then((d) => { setStages(d.stages); setContacts(d.contacts); }).catch(() => undefined);
    }, [authLoading, user, load, getAccessToken]);

    useEffect(() => {
        if (!runs.some((r) => r.status === "running")) return;
        const timer = window.setTimeout(() => void load(), 3000);
        return () => window.clearTimeout(timer);
    }, [runs, load]);

    const fillAgents = (input: AutomationInput): AutomationInput => ({
        ...input,
        steps: input.steps.map((s) => (s.type === "start_ai_call" && !s.workflow_id ? { ...s, workflow_id: agents[0]?.id ?? null } : s)),
    });

    const save = async () => {
        if (!editing) return;
        setSaving(true);
        setError(null);
        try {
            if (editing.id) await automationsApi.update(editing.id, editing.input);
            else await automationsApi.create(editing.input);
            setEditing(null);
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not save the automation.");
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (automation: Automation) => {
        try {
            await automationsApi.update(automation.id, { is_active: !automation.is_active });
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not update the automation.");
        }
    };

    const remove = async (automation: Automation) => {
        try {
            await automationsApi.remove(automation.id);
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not delete the automation.");
        }
    };

    const runTest = async () => {
        if (!testing || !testTarget) return;
        const [kind, id] = testTarget.split(":");
        try {
            await automationsApi.test(testing.id, kind === "call" ? { workflow_run_id: Number(id) } : { contact_id: Number(id) });
            setTesting(null);
            setTestTarget("");
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not start a test run.");
        }
    };

    const nameOf = (id: number) => automations.find((a) => a.id === id)?.name ?? `Automation #${id}`;

    const counts = useMemo(() => {
        const c = { live: 0, paused: 0, draft: 0 };
        for (const a of automations) c[statusOf(a)] += 1;
        return c;
    }, [automations]);

    const visible = useMemo(() => {
        const q = search.trim().toLowerCase();
        const rows = automations.filter((a) => (tab === "all" || statusOf(a) === tab) && (!q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)));
        return rows.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "runs" ? b.run_count - a.run_count : modifiedAt(b).localeCompare(modifiedAt(a)));
    }, [automations, search, tab, sort]);

    return (
        <PageLayout
            title="Agentic AI"
            description="Multi-step automations that act on calls, leads and invoices: the AI decides, then updates your CRM, books follow-ups and places calls."
        >
            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            <ListToolbar
                search={search}
                onSearch={setSearch}
                placeholder="Search automations…"
                tabs={[
                    { key: "all", label: "All", count: automations.length },
                    { key: "live", label: "Live", count: counts.live },
                    { key: "paused", label: "Paused", count: counts.paused },
                    { key: "draft", label: "Drafts", count: counts.draft },
                ]}
                tab={tab}
                onTab={setTab}
                sorts={[{ key: "recent", label: "Most recent" }, { key: "name", label: "Name A–Z" }, { key: "runs", label: "Most runs" }]}
                sort={sort}
                onSort={setSort}
                actions={<Button onClick={() => setChoosing(true)}><Plus className="mr-1 h-4 w-4" />Create Agentic AI</Button>}
            />

            <StatTiles items={[
                { label: "Total agentic AI", value: automations.length, icon: GitBranch },
                { label: "Live", value: counts.live, icon: Play },
                { label: "Total runs", value: summary.total_runs, icon: Zap },
                { label: "Leads reached", value: summary.leads_reached, icon: Users },
                { label: "Running now", value: summary.running_now, icon: Radio },
            ]} />

            <ListTable
                columns={TABLE_COLUMNS}
                headers={[
                    { label: "Name" }, { label: "Status" }, { label: "Channels" }, { label: "Runs", align: "right" },
                    { label: "Modified" }, { label: "Active", align: "center" }, { label: "Actions", align: "right" },
                ]}
                empty={loading ? (
                    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
                ) : visible.length === 0 ? (
                    <ListEmpty
                        icon={Workflow}
                        title={automations.length === 0 ? "No agentic AI yet" : "Nothing in this view"}
                        text={automations.length === 0 ? "Start from a template or build your own: the AI reads each call or lead and decides what happens next." : "Try another tab or clear the search."}
                        action={automations.length === 0 ? <Button onClick={() => setChoosing(true)}><Plus className="mr-1 h-4 w-4" />Create Agentic AI</Button> : undefined}
                    />
                ) : undefined}
            >
                {visible.map((automation) => {
                    const trigger = TRIGGERS[automation.trigger];
                    const TriggerIcon = trigger?.icon ?? Zap;
                    const status = statusOf(automation);
                    return (
                        <div key={automation.id} className="grid items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/50" style={{ gridTemplateColumns: TABLE_COLUMNS }}>
                            <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">{automation.name}</p>
                                <p className="flex items-center gap-1 truncate text-xs text-muted-foreground"><TriggerIcon className="h-3 w-3 shrink-0" />{trigger?.label ?? automation.trigger} · {automation.steps.length} step{automation.steps.length === 1 ? "" : "s"}</p>
                            </div>
                            <div><StatusPill tone={status}>{STATUS_LABEL[status]}</StatusPill></div>
                            <div className="flex flex-wrap gap-1">
                                {channelsOf(automation).map((channel) => <span key={channel} className="rounded-md border border-border bg-raised px-2 py-0.5 text-xs text-secondary-foreground">{channel}</span>)}
                            </div>
                            <span className="text-right tabular-nums text-foreground">{automation.run_count}</span>
                            <span className="text-sm text-muted-foreground">{modifiedAt(automation) ? formatDateTime(modifiedAt(automation)) : "—"}</span>
                            <div className="flex justify-center"><Switch aria-label={`${automation.is_active ? "Pause" : "Turn on"} ${automation.name}`} checked={automation.is_active} onCheckedChange={() => void toggle(automation)} /></div>
                            <div className="flex justify-end gap-0.5">
                                <Button variant="ghost" size="icon" aria-label={`Test ${automation.name}`} title="Test" className="text-muted-foreground hover:bg-accent" onClick={() => setTesting(automation)}><FlaskConical className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Edit ${automation.name}`} title="Edit" className="text-muted-foreground hover:bg-accent" onClick={() => setEditing({ id: automation.id, input: { name: automation.name, description: automation.description, trigger: automation.trigger, conditions: automation.conditions, steps: automation.steps, is_active: automation.is_active } })}><Pencil className="h-4 w-4" /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Delete ${automation.name}`} title="Delete" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => void remove(automation)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                        </div>
                    );
                })}
            </ListTable>

            <section className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Recent runs</h2>
                {runs.length === 0 ? (
                    <p className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">Runs appear here when an automation fires.</p>
                ) : (
                    <div className="space-y-2">
                        {runs.slice(0, 20).map((run) => (
                            <details key={run.id} className="group rounded-2xl border border-border bg-card p-4">
                                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3">
                                    <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize", RUN_STYLE[run.status])}>{run.status}</span>
                                    <span className="font-medium text-foreground">{nameOf(run.automation_id)}</span>
                                    <span className="text-xs text-muted-foreground">{run.created_at ? formatDateTime(run.created_at) : ""}{run.event?.test ? " · test" : ""}{run.event?.name ? ` · ${String(run.event.name)}` : ""}</span>
                                </summary>
                                <ol className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
                                    {run.log.map((entry, i) => (
                                        <li key={i} className="flex items-start gap-2">
                                            {entry.error ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />}
                                            <span className="text-secondary-foreground"><span className="font-medium text-foreground">{STEPS[entry.type as StepType]?.label ?? entry.type}:</span> {entry.error ?? entry.result}</span>
                                        </li>
                                    ))}
                                    {run.log.length === 0 && <li className="text-muted-foreground">Starting…</li>}
                                </ol>
                            </details>
                        ))}
                    </div>
                )}
            </section>

            {/* Create: blank or from a template */}
            <Dialog open={choosing} onOpenChange={setChoosing}>
                <DialogContent className="border-border bg-card sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>Create Agentic AI</DialogTitle>
                        <DialogDescription>Start from a ready-made flow or build your own. You can change every step before saving.</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {TEMPLATES.map((template) => (
                            <button key={template.name} type="button" onClick={() => { setChoosing(false); setEditing({ id: null, input: fillAgents(structuredClone(template.input)) }); }}
                                className="rounded-2xl border border-border bg-raised/50 p-4 text-left transition-colors hover:border-primary/50 hover:bg-raised">
                                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-primary"><Workflow className="h-4 w-4" /></span>
                                <p className="mt-3 font-semibold text-foreground">{template.name}</p>
                                <p className="mt-1 text-sm leading-5 text-muted-foreground">{template.description}</p>
                            </button>
                        ))}
                        <button type="button" onClick={() => { setChoosing(false); setEditing({ id: null, input: blankInput() }); }}
                            className="flex items-center gap-3 rounded-2xl border border-dashed border-border p-4 text-left transition-colors hover:border-primary/50 hover:bg-raised sm:col-span-2">
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-primary"><Plus className="h-4 w-4" /></span>
                            <span><span className="block font-semibold text-foreground">Build from scratch</span><span className="text-sm text-muted-foreground">Pick a trigger and add your own steps.</span></span>
                        </button>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Builder */}
            <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
                <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>{editing?.id ? "Edit automation" : "New automation"}</DialogTitle>
                        <DialogDescription>When the trigger fires and the conditions match, the steps run in order. Use {"{{name}}"}, {"{{phone}}"} or {"{{disposition}}"} in text.</DialogDescription>
                    </DialogHeader>
                    {editing && (
                        <AutomationBuilder input={editing.input} onChange={(input) => setEditing({ ...editing, input })} agents={agents} stages={stages} />
                    )}
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setEditing(null)}>Cancel</Button>
                        <Button disabled={saving || !editing?.input.name.trim() || !editing?.input.steps.length} onClick={() => void save()}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save automation</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Test run */}
            <Dialog open={testing !== null} onOpenChange={(open) => { if (!open) setTesting(null); }}>
                <DialogContent className="border-border bg-card sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Test “{testing?.name}”</DialogTitle>
                        <DialogDescription>Runs every step now against a real {testing?.trigger === "call_completed" ? "call" : "lead"}, ignoring the conditions. Steps make real changes.</DialogDescription>
                    </DialogHeader>
                    <select className={SELECT} value={testTarget} onChange={(e) => setTestTarget(e.target.value)}>
                        <option value="">Choose…</option>
                        {testing?.trigger === "call_completed"
                            ? calls.map((c) => <option key={c.run_id} value={`call:${c.run_id}`}>#{c.run_id} · {c.customer_name || c.phone || "Unknown"} · {c.outcome.replace("_", " ")}</option>)
                            : contacts.map((c) => <option key={c.id} value={`lead:${c.id}`}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                    </select>
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setTesting(null)}>Cancel</Button>
                        <Button disabled={!testTarget} onClick={() => void runTest()}><FlaskConical className="mr-2 h-4 w-4" />Run test</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </PageLayout>
    );
}

function AutomationBuilder({ input, onChange, agents, stages }: {
    input: AutomationInput;
    onChange: (input: AutomationInput) => void;
    agents: { id: number; name: string }[];
    stages: string[];
}) {
    const setCondition = (key: string, value: unknown) => {
        const conditions = { ...input.conditions };
        if (value === "" || value === null || (Array.isArray(value) && value.length === 0)) delete conditions[key];
        else conditions[key] = value;
        onChange({ ...input, conditions });
    };
    const setStep = (index: number, patch: Record<string, unknown>) =>
        onChange({ ...input, steps: input.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
    const move = (index: number, delta: number) => {
        const steps = [...input.steps];
        const [step] = steps.splice(index, 1);
        steps.splice(index + delta, 0, step);
        onChange({ ...input, steps });
    };
    const addStep = (type: StepType) => {
        const defaults = { ...STEPS[type].defaults };
        if (type === "start_ai_call") defaults.workflow_id = agents[0]?.id ?? null;
        if (type === "update_lead_stage") defaults.stage = stages[1] ?? stages[0] ?? "";
        onChange({ ...input, steps: [...input.steps, { type, ...defaults } as AutomationStep] });
    };
    const outcomes = (input.conditions.outcomes as string[] | undefined) ?? [];
    const stageOptions = (current: unknown) => {
        const value = String(current ?? "");
        return value && !stages.includes(value) ? [...stages, value] : stages;
    };

    return (
        <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2"><Label htmlFor="a-name">Name</Label><Input id="a-name" className={FIELD} value={input.name} onChange={(e) => onChange({ ...input, name: e.target.value })} placeholder="e.g. Follow up hot leads" /></div>
            </div>

            <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><Zap className="h-4 w-4 text-primary" />When</p>
                <select aria-label="Trigger" className={SELECT} value={input.trigger} onChange={(e) => onChange({ ...input, trigger: e.target.value as TriggerId, conditions: {} })}>
                    {Object.entries(TRIGGERS).map(([id, t]) => <option key={id} value={id}>{t.label}</option>)}
                </select>
                {input.trigger === "call_completed" && (
                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1"><Label className="text-xs text-muted-foreground">Agent</Label>
                            <select className={SELECT} value={String(input.conditions.workflow_id ?? "")} onChange={(e) => setCondition("workflow_id", e.target.value ? Number(e.target.value) : "")}>
                                <option value="">Any agent</option>
                                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        </div>
                        <div className="space-y-1"><Label className="text-xs text-muted-foreground">Disposition contains</Label><Input className={FIELD} value={String(input.conditions.disposition_contains ?? "")} onChange={(e) => setCondition("disposition_contains", e.target.value)} placeholder="optional" /></div>
                        <div className="flex flex-wrap gap-2 sm:col-span-2">
                            {["connected", "missed", "failed", "not_connected"].map((o) => (
                                <button key={o} type="button" onClick={() => setCondition("outcomes", outcomes.includes(o) ? outcomes.filter((x) => x !== o) : [...outcomes, o])}
                                    className={cn("rounded-full border px-3 py-1 text-xs font-medium capitalize", outcomes.includes(o) ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent")}>
                                    {o.replace("_", " ")}
                                </button>
                            ))}
                            <span className="self-center text-xs text-muted-foreground">{outcomes.length ? "" : "Any outcome"}</span>
                        </div>
                    </div>
                )}
                {input.trigger === "lead_created" && (
                    <div className="space-y-1"><Label className="text-xs text-muted-foreground">Only for source</Label><Input className={FIELD} value={String(input.conditions.source ?? "")} onChange={(e) => setCondition("source", e.target.value)} placeholder="any (e.g. manual, automation)" /></div>
                )}
                {input.trigger === "lead_stage_changed" && (
                    <div className="space-y-1"><Label className="text-xs text-muted-foreground">Moved to stage</Label>
                        <select className={SELECT} value={String(input.conditions.to_stage ?? "")} onChange={(e) => setCondition("to_stage", e.target.value)}>
                            <option value="">Any stage</option>
                            {stages.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                    </div>
                )}
                {input.trigger === "document_status_changed" && (
                    <div className="grid grid-cols-2 gap-3">
                        <select aria-label="Document type" className={SELECT} value={String(input.conditions.kind ?? "")} onChange={(e) => setCondition("kind", e.target.value)}>
                            <option value="">Quote or invoice</option><option value="quote">Quote</option><option value="invoice">Invoice</option>
                        </select>
                        <select aria-label="Status" className={SELECT} value={String(input.conditions.status ?? "")} onChange={(e) => setCondition("status", e.target.value)}>
                            <option value="">Any status</option>
                            {["sent", "accepted", "rejected", "partially_paid", "paid", "overdue"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
                        </select>
                    </div>
                )}
            </div>

            <div className="space-y-2">
                {input.steps.map((step, index) => {
                    const meta = STEPS[step.type];
                    const Icon = meta.icon;
                    return (
                        <div key={index} className="rounded-xl border border-border bg-raised/50 p-3">
                            <div className="flex items-center gap-2">
                                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-primary"><Icon className="h-3.5 w-3.5" /></span>
                                <p className="flex-1 text-sm font-semibold text-foreground">{index + 1}. {meta.label}</p>
                                <Button variant="ghost" size="icon" aria-label="Move up" className="h-7 w-7 text-muted-foreground" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                                <Button variant="ghost" size="icon" aria-label="Move down" className="h-7 w-7 text-muted-foreground" disabled={index === input.steps.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                                <Button variant="ghost" size="icon" aria-label="Remove step" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => onChange({ ...input, steps: input.steps.filter((_, i) => i !== index) })}><Trash2 className="h-3.5 w-3.5" /></Button>
                            </div>
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                                {step.type === "ai_decision" && <Textarea rows={2} className="border-border bg-raised text-foreground sm:col-span-2" value={String(step.question ?? "")} onChange={(e) => setStep(index, { question: e.target.value })} />}
                                {step.type === "update_lead_stage" && (
                                    <select className={SELECT} value={String(step.stage ?? "")} onChange={(e) => setStep(index, { stage: e.target.value })}>
                                        {stageOptions(step.stage).map((s) => <option key={s} value={s}>{s}</option>)}
                                    </select>
                                )}
                                {step.type === "create_lead" && (
                                    <>
                                        <Input className={FIELD} value={String(step.name ?? "")} onChange={(e) => setStep(index, { name: e.target.value })} placeholder="Lead name" />
                                        <select className={SELECT} value={String(step.stage ?? "")} onChange={(e) => setStep(index, { stage: e.target.value })}>{stageOptions(step.stage).map((s) => <option key={s} value={s}>{s}</option>)}</select>
                                    </>
                                )}
                                {step.type === "create_task" && (
                                    <>
                                        <Input className={`${FIELD} sm:col-span-2`} value={String(step.title ?? "")} onChange={(e) => setStep(index, { title: e.target.value })} placeholder="Task title" />
                                        <div className="flex items-center gap-2"><Label className="shrink-0 text-xs text-muted-foreground">Due in (hours)</Label><Input type="number" min={0} className={FIELD} value={Number(step.due_in_hours ?? 24)} onChange={(e) => setStep(index, { due_in_hours: Number(e.target.value) })} /></div>
                                        <select className={SELECT} value={String(step.priority ?? "medium")} onChange={(e) => setStep(index, { priority: e.target.value })}>
                                            <option value="low">Low priority</option><option value="medium">Medium priority</option><option value="high">High priority</option>
                                        </select>
                                    </>
                                )}
                                {step.type === "add_note" && <Input className={`${FIELD} sm:col-span-2`} value={String(step.text ?? "")} onChange={(e) => setStep(index, { text: e.target.value })} />}
                                {step.type === "start_ai_call" && (
                                    <select className={`${SELECT} sm:col-span-2`} value={String(step.workflow_id ?? "")} onChange={(e) => setStep(index, { workflow_id: Number(e.target.value) || null })}>
                                        <option value="">Choose agent</option>
                                        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                    </select>
                                )}
                                {step.type === "wait" && <div className="flex items-center gap-2"><Input type="number" min={1} className={FIELD} value={Number(step.minutes ?? 60)} onChange={(e) => setStep(index, { minutes: Number(e.target.value) })} /><span className="text-sm text-muted-foreground">minutes</span></div>}
                                {step.type === "send_webhook" && <Input className={`${FIELD} sm:col-span-2`} value={String(step.url ?? "")} onChange={(e) => setStep(index, { url: e.target.value })} placeholder="https://example.com/hook" />}
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Add a step</p>
                <div className="grid gap-2 sm:grid-cols-2">
                    {(Object.keys(STEPS) as StepType[]).map((type) => {
                        const meta = STEPS[type];
                        const Icon = meta.icon;
                        return (
                            <button key={type} type="button" onClick={() => addStep(type)} className="flex items-start gap-2 rounded-xl border border-border bg-card p-2.5 text-left hover:border-primary/50 hover:bg-raised">
                                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                                <span><span className="block text-sm font-medium text-foreground">{meta.label}</span><span className="block text-xs text-muted-foreground">{meta.hint}</span></span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <label className="flex items-center gap-3 text-sm text-foreground"><Switch checked={input.is_active} onCheckedChange={(checked) => onChange({ ...input, is_active: checked })} />Turn on after saving</label>
            <p className="flex items-start gap-2 text-xs text-muted-foreground"><Bot className="mt-0.5 h-3.5 w-3.5 shrink-0" />AI decisions use the LLM in your Model Configurations. Automations can chain at most two levels deep, so they can’t loop forever.</p>
        </div>
    );
}
