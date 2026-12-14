"use client";

import { CalendarClock, Check, ClipboardList, MoreVertical, Pencil, Plus, Trash2, User } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { type CRMTask, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, type TaskStatus } from "./crmApi";

const PRIORITY_STYLES = {
  high: "bg-red-500/10 text-red-600 dark:text-red-400",
  medium: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  low: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
};
const STATUS_STYLES: Record<TaskStatus, string> = {
  open: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  in_progress: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  done: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
};

function dueLabel(task: CRMTask): { text: string; overdue: boolean } | null {
  if (!task.due_at) return null;
  const due = new Date(task.due_at);
  return {
    text: due.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
    overdue: task.status !== "done" && due.getTime() < Date.now(),
  };
}

export function TasksList({ tasks, compact = false, onToggleDone, onEdit, onDelete, onOpenLead, onCreate }: {
  tasks: CRMTask[];
  compact?: boolean;
  onToggleDone: (task: CRMTask) => void;
  onEdit: (task: CRMTask) => void;
  onDelete: (task: CRMTask) => void;
  onOpenLead?: (contactId: number) => void;
  onCreate: () => void;
}) {
  if (tasks.length === 0) {
    return (
      <div className={cn("flex flex-col items-center justify-center text-center", compact ? "py-6" : "py-20")}>
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary"><ClipboardList className="h-6 w-6" /></span>
        <p className="mt-3 font-semibold">No tasks found</p>
        <p className="mt-1 max-w-xs text-sm text-muted-foreground">Try adjusting your task filters or create a new task.</p>
        <Button className="mt-4" size="sm" onClick={onCreate}><Plus className="mr-1 h-4 w-4" />Create task</Button>
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {tasks.map((task) => {
        const due = dueLabel(task);
        const done = task.status === "done";
        return (
          <li key={task.id} className={cn("flex items-start gap-3 py-3", !compact && "px-4")}>
            <button
              type="button"
              onClick={() => onToggleDone(task)}
              aria-label={done ? `Mark ${task.title} as not done` : `Mark ${task.title} as done`}
              className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition", done ? "border-emerald-500 bg-emerald-500 text-white" : "border-muted-foreground/40 hover:border-primary")}
            >
              {done && <Check className="h-3 w-3" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", done && "text-muted-foreground line-through")}>{task.title}</p>
              {task.description && !compact && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>}
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className={cn("rounded-full px-2 py-0.5 font-medium", STATUS_STYLES[task.status])}>{TASK_STATUS_LABELS[task.status]}</span>
                <span className={cn("rounded-full px-2 py-0.5 font-medium", PRIORITY_STYLES[task.priority])}>{TASK_PRIORITY_LABELS[task.priority]}</span>
                {due && <span className={cn("inline-flex items-center gap-1", due.overdue && "font-medium text-destructive")}><CalendarClock className="h-3 w-3" />{due.overdue ? "Overdue · " : ""}{due.text}</span>}
                {task.contact_name && task.contact_id && !compact && (
                  onOpenLead ? <button type="button" className="inline-flex items-center gap-1 hover:text-foreground hover:underline" onClick={() => onOpenLead(task.contact_id!)}><User className="h-3 w-3" />{task.contact_name}</button>
                    : <span className="inline-flex items-center gap-1"><User className="h-3 w-3" />{task.contact_name}</span>
                )}
                {task.assignee_email && <span>→ {task.assignee_email}</span>}
              </div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Actions for ${task.title}`}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onEdit(task)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" onClick={() => onDelete(task)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
      })}
    </ul>
  );
}
