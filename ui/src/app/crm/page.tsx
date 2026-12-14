"use client";

import { ChevronRight, Filter, Home, LayoutList, ListTodo, Loader2, Plus, RefreshCw, Search, SlidersHorizontal, UserRound, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

import { crmApi, type CRMContact, type CRMContactList, type CRMMember, type CRMTask, DATE_PRESETS, type DatePreset, DEFAULT_STAGES, presetRange, stageColor, type TaskPriority, type TaskStatus } from "@/components/crm/crmApi";
import { FunnelBoard } from "@/components/crm/FunnelBoard";
import { LeadDrawer } from "@/components/crm/LeadDrawer";
import { LeadFormDialog } from "@/components/crm/LeadFormDialog";
import { LeadsTable } from "@/components/crm/LeadsTable";
import { TaskFormDialog } from "@/components/crm/TaskFormDialog";
import { TasksList } from "@/components/crm/TasksPanel";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type Tab = "leads" | "funnels" | "tasks";
const TABS: Array<{ id: Tab; label: string; icon: typeof UserRound }> = [
  { id: "leads", label: "Leads", icon: UserRound },
  { id: "funnels", label: "Funnels", icon: Filter },
  { id: "tasks", label: "Tasks", icon: ListTodo },
];
const EMPTY_LIST: CRMContactList = { contacts: [], total: 0, stages: DEFAULT_STAGES, stage_counts: {}, stage_colors: {} };
const controlClass = "h-9 rounded-lg border border-input bg-background px-3 text-sm shadow-xs";

type Confirm = { kind: "lead"; contact: CRMContact } | { kind: "task"; task: CRMTask } | null;

function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setDebounced(value), delay); return () => clearTimeout(timer); }, [value, delay]);
  return debounced;
}

function LeadManagement() {
  const { user, loading: authLoading, getAccessToken, redirectToLogin } = useAuth();
  const viewer = user as { email?: string | null; primaryEmail?: string | null } | null;
  const viewerEmail = viewer?.email ?? viewer?.primaryEmail ?? null;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: Tab = tabParam === "funnels" || tabParam === "tasks" ? tabParam : "leads";

  const [list, setList] = useState<CRMContactList>(EMPTY_LIST);
  const [tasks, setTasks] = useState<CRMTask[]>([]);
  const [members, setMembers] = useState<CRMMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Lead filters
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search);
  const [stageFilter, setStageFilter] = useState("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [showFilters, setShowFilters] = useState(false);

  // Task filters
  const [taskStatus, setTaskStatus] = useState<"all" | TaskStatus>("all");
  const [taskPriority, setTaskPriority] = useState<"all" | TaskPriority>("all");
  const [taskAssignee, setTaskAssignee] = useState("all");

  // Dialogs
  const [leadDialog, setLeadDialog] = useState<{ open: boolean; contact: CRMContact | null; stage?: string }>({ open: false, contact: null });
  const [taskDialog, setTaskDialog] = useState<{ open: boolean; task: CRMTask | null; contactId?: number | null }>({ open: false, task: null });
  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);

  useEffect(() => { if (!authLoading && !user) redirectToLogin(); }, [authLoading, user, redirectToLogin]);

  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "leads") params.delete("tab"); else params.set("tab", next);
    router.replace(`${pathname}${params.size ? `?${params}` : ""}`, { scroll: false });
  };

  const loadLeads = useCallback(async () => {
    const range = presetRange(datePreset);
    const data = await crmApi.listContacts(getAccessToken, {
      search: debouncedSearch.trim() || undefined,
      // The board always shows every stage; the stage filter applies to the table.
      stage: tab === "leads" && stageFilter !== "all" ? stageFilter : undefined,
      created_from: range.from,
      limit: 500,
    });
    setList({ ...EMPTY_LIST, ...data });
  }, [getAccessToken, debouncedSearch, stageFilter, datePreset, tab]);

  const loadTasks = useCallback(async () => {
    setTasks(await crmApi.listTasks(getAccessToken, {
      status: taskStatus === "all" ? undefined : taskStatus,
      priority: taskPriority === "all" ? undefined : taskPriority,
      assignee_user_id: taskAssignee === "all" ? undefined : Number(taskAssignee),
    }));
  }, [getAccessToken, taskStatus, taskPriority, taskAssignee]);

  const run = useCallback(async (work: () => Promise<unknown>) => {
    setError(null);
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Something went wrong."); }
  }, []);

  useEffect(() => {
    if (authLoading || !user) return;
    setLoading(true);
    void run(() => Promise.all([loadLeads(), loadTasks()])).finally(() => setLoading(false));
  }, [authLoading, user, loadLeads, loadTasks, run]);

  useEffect(() => {
    if (authLoading || !user) return;
    void crmApi.listMembers(getAccessToken).then(setMembers).catch(() => setMembers([]));
  }, [authLoading, user, getAccessToken]);

  // Optimistic stage move so dragging on the board feels instant.
  const changeStage = (contact: CRMContact, stage: string) => run(async () => {
    if (contact.stage === stage) return;
    setList((current) => {
      const counts = { ...current.stage_counts };
      counts[contact.stage] = Math.max(0, (counts[contact.stage] ?? 1) - 1);
      counts[stage] = (counts[stage] ?? 0) + 1;
      return { ...current, stage_counts: counts, contacts: current.contacts.map((item) => (item.id === contact.id ? { ...item, stage } : item)) };
    });
    try {
      await crmApi.updateContact(getAccessToken, contact.id, { stage });
    } finally {
      await loadLeads();
    }
  });

  const taskHandlers = {
    onToggleDone: (task: CRMTask) => void run(async () => { await crmApi.updateTask(getAccessToken, task.id, { status: task.status === "done" ? "open" : "done" }); await loadTasks(); }),
    onEdit: (task: CRMTask) => setTaskDialog({ open: true, task }),
    onDelete: (task: CRMTask) => setConfirm({ kind: "task", task }),
  };

  const drawerContact = list.contacts.find((contact) => contact.id === drawerId) ?? null;
  const totalLeads = useMemo(() => Object.values(list.stage_counts).reduce((sum, count) => sum + count, 0), [list.stage_counts]);
  const openTasks = tasks.filter((task) => task.status !== "done").length;
  const overdueTasks = tasks.filter((task) => task.status !== "done" && task.due_at && new Date(task.due_at).getTime() < Date.now()).length;
  const filtersActive = stageFilter !== "all" || datePreset !== "all" || search.trim() !== "";

  const createLead = () => setLeadDialog({ open: true, contact: null });

  return (
    <div className="min-h-full space-y-4 p-4 md:p-6">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
          <Link href="/overview" className="flex items-center gap-1 text-muted-foreground hover:text-foreground"><Home className="h-4 w-4" />Home</Link>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
          <span className="flex items-center gap-1.5 font-semibold"><Users className="h-4 w-4" />Lead Management</span>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={() => void run(() => Promise.all([loadLeads(), loadTasks()]))}><RefreshCw className="h-4 w-4" /></Button>
          <Button onClick={createLead}><Plus className="mr-1 h-4 w-4" />Create Lead</Button>
        </div>
      </header>

      {/* Summary */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total leads" value={totalLeads} icon={<Users className="h-5 w-5" />} />
        {list.stages.slice(0, 2).map((stage) => (
          <StatCard key={stage} label={stage} value={list.stage_counts[stage] ?? 0} dot={stageColor(list, stage)} />
        ))}
        <StatCard label="Open tasks" value={openTasks} hint={overdueTasks ? `${overdueTasks} overdue` : undefined} icon={<ListTodo className="h-5 w-5" />} />
      </div>

      <main className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-xs">
        {/* View switcher + search */}
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="CRM views" className="flex rounded-xl bg-raised p-1">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)}
                className={cn("flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium transition", tab === id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                <Icon className="h-4 w-4" />{label}
              </button>
            ))}
          </div>
          {tab !== "tasks" && (
            <div className="relative min-w-56 flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, phone, email or company" className="h-9 rounded-lg pl-9" aria-label="Search leads" />
            </div>
          )}
        </div>

        {/* Filters */}
        {tab === "tasks" ? (
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Task status" className={controlClass} value={taskStatus} onChange={(event) => setTaskStatus(event.target.value as typeof taskStatus)}>
              <option value="all">All status</option><option value="open">To do</option><option value="in_progress">In progress</option><option value="done">Done</option>
            </select>
            <select aria-label="Task priority" className={controlClass} value={taskPriority} onChange={(event) => setTaskPriority(event.target.value as typeof taskPriority)}>
              <option value="all">All priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </select>
            <select aria-label="Task assignee" className={controlClass} value={taskAssignee} onChange={(event) => setTaskAssignee(event.target.value)}>
              <option value="all">All agents</option>{members.map((member) => <option key={member.id} value={member.id}>{member.email ?? `User ${member.id}`}</option>)}
            </select>
            {(taskStatus !== "all" || taskPriority !== "all" || taskAssignee !== "all") && <Button variant="ghost" size="sm" onClick={() => { setTaskStatus("all"); setTaskPriority("all"); setTaskAssignee("all"); }}>Clear</Button>}
            <Button className="ml-auto" onClick={() => setTaskDialog({ open: true, task: null })}><Plus className="mr-1 h-4 w-4" />Create Task</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={showFilters ? "secondary" : "outline"} size="sm" className="h-9" onClick={() => setShowFilters((value) => !value)}><SlidersHorizontal className="mr-1 h-4 w-4" />Filters</Button>
            <select aria-label="Created date" className={controlClass} value={datePreset} onChange={(event) => setDatePreset(event.target.value as DatePreset)}>
              {DATE_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.id === "all" ? "Created: any time" : `Created: ${preset.label.toLowerCase()}`}</option>)}
            </select>
            {filtersActive && <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setStageFilter("all"); setDatePreset("all"); }}><X className="mr-1 h-4 w-4" />Clear</Button>}
            <span className="ml-auto text-xs text-muted-foreground">{list.total} {list.total === 1 ? "lead" : "leads"}</span>
          </div>
        )}
        {showFilters && tab === "leads" && (
          <div className="flex flex-wrap gap-1.5 rounded-xl bg-raised p-3">
            <span className="mr-1 self-center text-xs font-medium text-muted-foreground">Stage</span>
            {["all", ...list.stages].map((stage) => {
              const active = stageFilter === stage;
              return <button key={stage} type="button" aria-pressed={active} onClick={() => setStageFilter(stage)} className={cn("rounded-full border px-3 py-1 text-xs font-medium", active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:border-primary/50")}>{stage === "all" ? "All stages" : `${stage} (${list.stage_counts[stage] ?? 0})`}</button>;
            })}
          </div>
        )}

        {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}

        {/* Content */}
        <div className={cn(tab !== "funnels" && "rounded-xl border border-border")}>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
          ) : tab === "tasks" ? (
            <TasksList tasks={tasks} onCreate={() => setTaskDialog({ open: true, task: null })} onOpenLead={(id) => setDrawerId(id)} {...taskHandlers} />
          ) : tab === "funnels" ? (
            <FunnelBoard data={list} onOpen={(contact) => setDrawerId(contact.id)} onStageChange={(contact, stage) => void changeStage(contact, stage)} onCreateInStage={(stage) => setLeadDialog({ open: true, contact: null, stage })} />
          ) : list.contacts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary"><LayoutList className="h-7 w-7" /></span>
              <p className="mt-4 font-semibold">No leads found</p>
              <p className="mt-1 text-sm text-muted-foreground">{filtersActive ? "Try adjusting your filters or create a new lead." : "Create your first lead to start filling your funnel."}</p>
              <Button className="mt-5" onClick={createLead}><Plus className="mr-1 h-4 w-4" />Create Lead</Button>
            </div>
          ) : (
            <LeadsTable data={list} viewerEmail={viewerEmail} onOpen={(contact) => setDrawerId(contact.id)} onEdit={(contact) => setLeadDialog({ open: true, contact })} onDelete={(contact) => setConfirm({ kind: "lead", contact })} onStageChange={(contact, stage) => void changeStage(contact, stage)} />
          )}
        </div>
      </main>

      <LeadFormDialog
        open={leadDialog.open}
        onOpenChange={(open) => setLeadDialog((current) => ({ ...current, open }))}
        stages={list.stages}
        contact={leadDialog.contact}
        defaultStage={leadDialog.stage}
        onSubmit={async (values) => {
          if (leadDialog.contact) await crmApi.updateContact(getAccessToken, leadDialog.contact.id, values);
          else await crmApi.createContact(getAccessToken, values);
          await loadLeads();
        }}
      />

      <TaskFormDialog
        open={taskDialog.open}
        onOpenChange={(open) => setTaskDialog((current) => ({ ...current, open }))}
        task={taskDialog.task}
        contacts={list.contacts}
        members={members}
        defaultContactId={taskDialog.contactId}
        onSubmit={async (values) => {
          if (taskDialog.task) await crmApi.updateTask(getAccessToken, taskDialog.task.id, values);
          else await crmApi.createTask(getAccessToken, values);
          await loadTasks();
        }}
      />

      <LeadDrawer
        contact={drawerContact}
        list={list}
        tasks={tasks}
        onClose={() => setDrawerId(null)}
        onStageChange={(contact, stage) => void changeStage(contact, stage)}
        onSaveNotes={async (contact, notes) => run(async () => { await crmApi.updateContact(getAccessToken, contact.id, { notes }); await loadLeads(); })}
        onEdit={(contact) => setLeadDialog({ open: true, contact })}
        onDelete={(contact) => setConfirm({ kind: "lead", contact })}
        onCreateTask={(contact) => setTaskDialog({ open: true, task: null, contactId: contact.id })}
        taskHandlers={taskHandlers}
      />

      <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "lead" ? `Delete ${confirm.contact.name}?` : "Delete this task?"}</AlertDialogTitle>
            <AlertDialogDescription>{confirm?.kind === "lead" ? "This permanently removes the lead and its tasks. This cannot be undone." : "This permanently removes the task. This cannot be undone."}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => {
              const target = confirm;
              setConfirm(null);
              if (target?.kind === "lead") void run(async () => { await crmApi.deleteContact(getAccessToken, target.contact.id); setDrawerId(null); await Promise.all([loadLeads(), loadTasks()]); });
              if (target?.kind === "task") void run(async () => { await crmApi.deleteTask(getAccessToken, target.task.id); await loadTasks(); });
            }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StatCard({ label, value, icon, dot, hint }: { label: string; value: number; icon?: React.ReactNode; dot?: string; hint?: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4 shadow-xs">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary" style={dot ? { backgroundColor: `${dot}22`, color: dot } : undefined}>
        {icon ?? <span className="h-3 w-3 rounded-full" style={{ backgroundColor: dot }} />}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold leading-tight">{value}</p>
        {hint && <p className="text-xs font-medium text-destructive">{hint}</p>}
      </div>
    </div>
  );
}

export default function CRMPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>}>
      <LeadManagement />
    </Suspense>
  );
}
