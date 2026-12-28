"use client";

import { CheckCircle2, Circle, Delete, Loader2, Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { crmApi,type CRMContact } from "@/components/crm/crmApi";
import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth";
import { dialerApi, type DialerCall, type DialerOptions } from "@/lib/businessApi";
import { formatDateTime } from "@/lib/dateTime";
import { cn } from "@/lib/utils";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0", "#"];
const SELECT = "h-11 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground";
const OUTCOME = {
    connected: { label: "Connected", className: "border-success/30 bg-success/10 text-success", icon: CheckCircle2 },
    missed: { label: "Missed", className: "border-warning/40 bg-warning/10 text-warning", icon: PhoneMissed },
    failed: { label: "Failed", className: "border-destructive/40 bg-destructive/10 text-destructive", icon: PhoneOff },
    not_connected: { label: "Not connected", className: "border-border bg-raised text-muted-foreground", icon: Circle },
} as const;

function duration(seconds: number | null) {
    if (!seconds) return "—";
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return m ? `${m}m ${s}s` : `${s}s`;
}

export default function DialerPage() {
    const { user, loading: authLoading, getAccessToken } = useAuth();
    const [options, setOptions] = useState<DialerOptions | null>(null);
    const [history, setHistory] = useState<DialerCall[]>([]);
    const [contacts, setContacts] = useState<CRMContact[]>([]);
    const [number, setNumber] = useState("");
    const [contact, setContact] = useState<CRMContact | null>(null);
    const [leadSearch, setLeadSearch] = useState("");
    const [agentId, setAgentId] = useState<number | null>(null);
    const [configId, setConfigId] = useState<number | null>(null);
    const [fromId, setFromId] = useState<number | null>(null);
    const [calling, setCalling] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [started, setStarted] = useState<{ runId: number; workflowId: number } | null>(null);

    const loadHistory = useCallback(async () => {
        try {
            setHistory((await dialerApi.history(25)).calls);
        } catch {
            setHistory([]);
        }
    }, []);

    useEffect(() => {
        if (authLoading || !user) return;
        void dialerApi.options().then((data) => {
            setOptions(data);
            setAgentId(data.agents[0]?.id ?? null);
            const preferred = data.telephony_configurations.find((c) => c.is_default) ?? data.telephony_configurations[0];
            setConfigId(preferred?.id ?? null);
        }).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load dialer settings."));
        void crmApi.listContacts(getAccessToken, { limit: 200 }).then((data) => setContacts(data.contacts.filter((c) => c.phone))).catch(() => setContacts([]));
        void loadHistory();
        const phone = new URLSearchParams(window.location.search).get("phone");
        if (phone) setNumber(phone);
    }, [authLoading, user, getAccessToken, loadHistory]);

    const config = options?.telephony_configurations.find((c) => c.id === configId) ?? null;
    const leadQuery = leadSearch.trim().toLowerCase();
    const leadMatches = useMemo(
        () => contacts.filter((c) => !leadQuery || c.name.toLowerCase().includes(leadQuery) || (c.phone ?? "").includes(leadQuery) || (c.company ?? "").toLowerCase().includes(leadQuery)).slice(0, 8),
        [contacts, leadQuery],
    );

    const press = (key: string) => {
        setContact(null);
        setNumber((prev) => (prev + key).slice(0, 20));
    };

    const chooseLead = (lead: CRMContact) => {
        setContact(lead);
        setNumber(lead.phone ?? "");
        setLeadSearch("");
    };

    const dial = async () => {
        if (!agentId) return;
        setCalling(true);
        setError(null);
        setStarted(null);
        try {
            const result = await dialerApi.call({
                workflow_id: agentId,
                phone_number: number.trim(),
                contact_id: contact?.id ?? null,
                telephony_configuration_id: configId,
                from_phone_number_id: fromId,
            });
            setStarted({ runId: result.workflow_run_id, workflowId: result.workflow_id });
            window.setTimeout(() => void loadHistory(), 1500);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not start the call.");
        } finally {
            setCalling(false);
        }
    };

    const noTelephony = options && options.telephony_configurations.length === 0;
    const noAgents = options && options.agents.length === 0;

    return (
        <PageLayout title="Dialer" description="Call any number or CRM lead with one of your AI agents. The agent talks; the call is recorded and logged.">
            {(noTelephony || noAgents) && (
                <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm leading-6 text-foreground">
                    {noTelephony && <p>Add a phone provider in <Link href="/telephony-configurations" className="font-medium text-primary hover:underline">Telephony</Link> before you can place calls.</p>}
                    {noAgents && <p>Create a voice agent in <Link href="/workflow/create" className="font-medium text-primary hover:underline">AI Agents</Link> first.</p>}
                </div>
            )}

            <div className="grid gap-6 lg:grid-cols-5">
                <section className="space-y-5 rounded-2xl border border-border bg-card p-5 sm:p-6 lg:col-span-2">
                    <div className="space-y-2">
                        <Label htmlFor="lead-search">Call a lead</Label>
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <Input id="lead-search" value={leadSearch} onChange={(e) => setLeadSearch(e.target.value)} placeholder="Search name, company or phone" className="h-11 border-border bg-raised pl-9 text-foreground placeholder:text-muted-foreground" />
                        </div>
                        {leadSearch && (
                            <ul className="max-h-56 overflow-auto rounded-xl border border-border bg-raised">
                                {leadMatches.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No leads with a phone number match.</li>}
                                {leadMatches.map((lead) => (
                                    <li key={lead.id}>
                                        <button type="button" onClick={() => chooseLead(lead)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent">
                                            <span className="truncate font-medium text-foreground">{lead.name}{lead.company ? <span className="text-muted-foreground"> · {lead.company}</span> : null}</span>
                                            <span className="shrink-0 text-xs text-muted-foreground">{lead.phone}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    <div className="rounded-2xl border border-border bg-raised/60 p-4 text-center">
                        {contact && <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary">{contact.name}</p>}
                        <div className="flex items-center gap-2">
                            <Input aria-label="Phone number" value={number} onChange={(e) => { setContact(null); setNumber(e.target.value); }} placeholder="+91 98765 43210" className="h-14 border-0 bg-transparent text-center text-2xl font-semibold tracking-wide text-foreground shadow-none focus-visible:ring-0" />
                            <Button variant="ghost" size="icon" aria-label="Delete digit" className="text-muted-foreground hover:bg-accent" onClick={() => { setContact(null); setNumber((prev) => prev.slice(0, -1)); }}><Delete className="h-5 w-5" /></Button>
                        </div>
                        <div className="mx-auto mt-3 grid max-w-[264px] grid-cols-3 gap-3">
                            {KEYS.map((key) => (
                                <button key={key} type="button" onClick={() => press(key)} className="h-14 rounded-2xl border border-border bg-card text-xl font-semibold text-foreground transition-colors hover:border-primary/50 hover:bg-accent">
                                    {key}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="grid gap-3">
                        <div className="space-y-2">
                            <Label htmlFor="agent">AI agent</Label>
                            <select id="agent" className={SELECT} value={agentId ?? ""} onChange={(e) => setAgentId(Number(e.target.value) || null)}>
                                {options?.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-2">
                                <Label htmlFor="provider">Provider</Label>
                                <select id="provider" className={SELECT} value={configId ?? ""} onChange={(e) => { setConfigId(Number(e.target.value) || null); setFromId(null); }}>
                                    {options?.telephony_configurations.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.provider})</option>)}
                                </select>
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="from">Caller ID</Label>
                                <select id="from" className={SELECT} value={fromId ?? ""} onChange={(e) => setFromId(Number(e.target.value) || null)}>
                                    <option value="">Automatic</option>
                                    {config?.phone_numbers.map((n) => <option key={n.id} value={n.id}>{n.label ? `${n.label} · ` : ""}{n.address}</option>)}
                                </select>
                            </div>
                        </div>
                    </div>

                    {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}
                    {started && (
                        <p className="rounded-xl border border-success/25 bg-success/5 px-4 py-3 text-sm text-foreground">
                            Calling now. <Link href={`/workflow/${started.workflowId}/run/${started.runId}`} className="font-medium text-primary hover:underline">Open call #{started.runId}</Link>
                        </p>
                    )}

                    <Button className="h-12 w-full text-base" disabled={calling || !agentId || !configId || number.replace(/\D/g, "").length < 6} onClick={() => void dial()}>
                        {calling ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Phone className="mr-2 h-5 w-5" />}
                        Call with AI agent
                    </Button>
                </section>

                <section className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6 lg:col-span-3">
                    <div className="flex items-center justify-between">
                        <div>
                            <h2 className="text-lg font-semibold text-foreground">Recent phone calls</h2>
                            <p className="text-sm text-muted-foreground">Dialer, campaign and inbound calls</p>
                        </div>
                        <Button variant="ghost" size="icon" aria-label="Refresh" className="text-muted-foreground hover:bg-accent" onClick={() => void loadHistory()}><RefreshCw className="h-4 w-4" /></Button>
                    </div>
                    {history.length === 0 ? (
                        <p className="rounded-xl bg-raised/50 p-6 text-center text-sm text-muted-foreground">No phone calls yet.</p>
                    ) : (
                        <ul className="divide-y divide-border/60">
                            {history.map((call) => {
                                const style = OUTCOME[call.outcome];
                                const Icon = style.icon;
                                const DirectionIcon = call.direction === "inbound" ? PhoneIncoming : PhoneOutgoing;
                                return (
                                    <li key={call.run_id} className="flex items-center gap-3 py-3">
                                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-primary"><DirectionIcon className="h-4 w-4" /></span>
                                        <Link href={`/workflow/${call.workflow_id}/run/${call.run_id}`} className="min-w-0 flex-1">
                                            <p className="truncate font-medium text-foreground hover:text-primary">{call.customer_name || call.phone || "Unknown number"}</p>
                                            <p className="truncate text-xs text-muted-foreground">{formatDateTime(call.created_at)} · {call.agent_name} · {call.source}</p>
                                        </Link>
                                        <span className="hidden text-sm text-secondary-foreground sm:inline">{duration(call.duration_seconds)}</span>
                                        <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium", style.className)}><Icon className="h-3 w-3" />{style.label}</span>
                                        {call.phone && (
                                            <Button variant="ghost" size="icon" aria-label={`Call ${call.phone} again`} className="text-muted-foreground hover:bg-accent hover:text-primary" onClick={() => { setContact(null); setNumber(call.phone ?? ""); }}>
                                                <Phone className="h-4 w-4" />
                                            </Button>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            </div>
        </PageLayout>
    );
}
