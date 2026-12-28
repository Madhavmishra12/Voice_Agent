"use client";

import { CheckCircle2, ChevronLeft, ChevronRight, Circle, Loader2, Plus, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { crmApi, type CRMContact, type CRMMember, type CRMTask, type TaskInput } from "@/components/crm/crmApi";
import { TaskFormDialog } from "@/components/crm/TaskFormDialog";
import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { formatMoney, salesApi, type SalesDocument } from "@/lib/businessApi";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PRIORITY_DOT = { high: "bg-destructive", medium: "bg-primary", low: "bg-muted-foreground" } as const;

function dayKey(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthGrid(month: Date) {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7; // Monday first
    const start = new Date(first);
    start.setDate(first.getDate() - offset);
    return Array.from({ length: 42 }, (_, i) => {
        const day = new Date(start);
        day.setDate(start.getDate() + i);
        return day;
    });
}

type CalendarEntry =
    | { kind: "task"; task: CRMTask }
    | { kind: "document"; doc: SalesDocument };

export default function CalendarPage() {
    const { user, loading: authLoading, getAccessToken } = useAuth();
    const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
    const [selected, setSelected] = useState(() => dayKey(new Date()));
    const [tasks, setTasks] = useState<CRMTask[]>([]);
    const [documents, setDocuments] = useState<SalesDocument[]>([]);
    const [contacts, setContacts] = useState<CRMContact[]>([]);
    const [members, setMembers] = useState<CRMMember[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [dialog, setDialog] = useState<{ open: boolean; task: CRMTask | null }>({ open: false, task: null });

    const days = useMemo(() => monthGrid(month), [month]);

    const load = useCallback(async () => {
        setError(null);
        const from = days[0];
        const to = new Date(days[41]);
        to.setDate(to.getDate() + 1);
        try {
            const [taskList, docs] = await Promise.all([
                crmApi.listTasks(getAccessToken, { due_from: from.toISOString(), due_to: to.toISOString() }),
                salesApi.list().catch(() => [] as SalesDocument[]),
            ]);
            setTasks(taskList);
            setDocuments(docs.filter((d) => d.due_date && !["paid", "void", "accepted", "rejected"].includes(d.status)));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load the calendar.");
        } finally {
            setLoading(false);
        }
    }, [days, getAccessToken]);

    useEffect(() => {
        if (authLoading || !user) return;
        void load();
    }, [authLoading, user, load]);

    useEffect(() => {
        if (authLoading || !user) return;
        void crmApi.listContacts(getAccessToken, { limit: 200 }).then((d) => setContacts(d.contacts)).catch(() => setContacts([]));
        void crmApi.listMembers(getAccessToken).then(setMembers).catch(() => setMembers([]));
    }, [authLoading, user, getAccessToken]);

    const byDay = useMemo(() => {
        const map = new Map<string, CalendarEntry[]>();
        const add = (key: string, entry: CalendarEntry) => map.set(key, [...(map.get(key) ?? []), entry]);
        tasks.forEach((task) => task.due_at && add(dayKey(new Date(task.due_at)), { kind: "task", task }));
        documents.forEach((doc) => doc.due_date && add(dayKey(new Date(doc.due_date)), { kind: "document", doc }));
        return map;
    }, [tasks, documents]);

    const today = dayKey(new Date());
    const selectedEntries = byDay.get(selected) ?? [];
    const openTasks = tasks.filter((t) => t.status !== "done");
    const overdue = openTasks.filter((t) => t.due_at && new Date(t.due_at) < new Date()).length;

    const toggleDone = async (task: CRMTask) => {
        try {
            await crmApi.updateTask(getAccessToken, task.id, { status: task.status === "done" ? "open" : "done" });
            await load();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not update the task.");
        }
    };

    const submitTask = async (values: TaskInput) => {
        if (dialog.task) await crmApi.updateTask(getAccessToken, dialog.task.id, values);
        else await crmApi.createTask(getAccessToken, values);
        await load();
    };

    return (
        <PageLayout
            title="Calendar"
            description="Follow-ups, callbacks and payment due dates in one view. Automations and your team add tasks here."
            actions={<Button onClick={() => setDialog({ open: true, task: null })}><Plus className="mr-1 h-4 w-4" />New task</Button>}
        >
            <div className="grid gap-3 sm:grid-cols-3">
                {[
                    { label: "Open follow-ups", value: openTasks.length },
                    { label: "Overdue", value: overdue },
                    { label: "Payments & quotes due", value: documents.length },
                ].map((tile) => (
                    <div key={tile.label} className="rounded-2xl border border-border bg-card p-4">
                        <p className="text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">{tile.label}</p>
                        <p className={cn("mt-2 text-2xl font-bold text-foreground", tile.label === "Overdue" && tile.value > 0 && "text-destructive")}>{tile.value}</p>
                    </div>
                ))}
            </div>

            {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            <div className="grid gap-6 lg:grid-cols-3">
                <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 lg:col-span-2">
                    <div className="mb-4 flex items-center justify-between">
                        <h2 className="text-lg font-semibold text-foreground">{month.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</h2>
                        <div className="flex items-center gap-1">
                            <Button variant="ghost" size="icon" aria-label="Previous month" className="text-muted-foreground hover:bg-accent" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="h-4 w-4" /></Button>
                            <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" onClick={() => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(dayKey(d)); }}>Today</Button>
                            <Button variant="ghost" size="icon" aria-label="Next month" className="text-muted-foreground hover:bg-accent" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="h-4 w-4" /></Button>
                        </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                        {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
                    </div>
                    {loading ? (
                        <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
                    ) : (
                        <div className="grid grid-cols-7 gap-1">
                            {days.map((day) => {
                                const key = dayKey(day);
                                const entries = byDay.get(key) ?? [];
                                const inMonth = day.getMonth() === month.getMonth();
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setSelected(key)}
                                        className={cn(
                                            "flex min-h-[84px] flex-col gap-1 rounded-xl border p-1.5 text-left transition-colors",
                                            selected === key ? "border-primary/60 bg-accent" : "border-border/60 hover:bg-raised",
                                            !inMonth && "opacity-40",
                                        )}
                                    >
                                        <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold", key === today ? "bg-primary text-primary-foreground" : "text-secondary-foreground")}>{day.getDate()}</span>
                                        {entries.slice(0, 2).map((entry) => (
                                            <span key={entry.kind === "task" ? `t${entry.task.id}` : `d${entry.doc.id}`} className={cn("truncate rounded-md px-1.5 py-0.5 text-[11px]", entry.kind === "task" ? (entry.task.status === "done" ? "bg-raised text-muted-foreground line-through" : "bg-primary/15 text-foreground") : "bg-success/10 text-success")}>
                                                {entry.kind === "task" ? entry.task.title : entry.doc.number}
                                            </span>
                                        ))}
                                        {entries.length > 2 && <span className="text-[11px] text-muted-foreground">+{entries.length - 2} more</span>}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </section>

                <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
                    <h2 className="text-lg font-semibold text-foreground">{new Date(`${selected}T00:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h2>
                    {selectedEntries.length === 0 ? (
                        <p className="rounded-xl bg-raised/50 p-6 text-center text-sm text-muted-foreground">Nothing scheduled.</p>
                    ) : (
                        <ul className="space-y-2">
                            {selectedEntries.map((entry) => entry.kind === "task" ? (
                                <li key={`t${entry.task.id}`} className="flex items-start gap-3 rounded-xl border border-border bg-raised/50 p-3">
                                    <button type="button" aria-label={entry.task.status === "done" ? "Mark as open" : "Mark as done"} onClick={() => void toggleDone(entry.task)} className="mt-0.5">
                                        {entry.task.status === "done" ? <CheckCircle2 className="h-5 w-5 text-success" /> : <Circle className="h-5 w-5 text-muted-foreground hover:text-primary" />}
                                    </button>
                                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setDialog({ open: true, task: entry.task })}>
                                        <p className={cn("font-medium text-foreground", entry.task.status === "done" && "text-muted-foreground line-through")}>{entry.task.title}</p>
                                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                            <span className={cn("h-1.5 w-1.5 rounded-full", PRIORITY_DOT[entry.task.priority])} />
                                            {entry.task.priority} priority
                                            {entry.task.due_at && ` · ${new Date(entry.task.due_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
                                            {entry.task.contact_name && ` · ${entry.task.contact_name}`}
                                        </p>
                                    </button>
                                </li>
                            ) : (
                                <li key={`d${entry.doc.id}`}>
                                    <Link href={`/quotes/${entry.doc.id}`} className="flex items-start gap-3 rounded-xl border border-success/25 bg-success/5 p-3 hover:bg-success/10">
                                        <ReceiptText className="mt-0.5 h-5 w-5 text-success" />
                                        <div className="min-w-0">
                                            <p className="font-medium text-foreground">{entry.doc.kind === "invoice" ? "Payment due" : "Quote expires"}: {entry.doc.number}</p>
                                            <p className="text-xs text-muted-foreground">{entry.doc.customer_name} · {formatMoney(entry.doc.total - entry.doc.amount_paid, entry.doc.currency)}</p>
                                        </div>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                    <Button variant="outline" className="w-full border-border" onClick={() => setDialog({ open: true, task: null })}><Plus className="mr-1 h-4 w-4" />Add a task</Button>
                </section>
            </div>

            <TaskFormDialog
                open={dialog.open}
                onOpenChange={(open) => setDialog((prev) => ({ ...prev, open }))}
                task={dialog.task}
                contacts={contacts}
                members={members}
                onSubmit={submitTask}
            />
        </PageLayout>
    );
}
