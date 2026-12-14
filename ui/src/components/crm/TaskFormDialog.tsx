"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { type CRMContact, type CRMMember, type CRMTask, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, type TaskInput, type TaskPriority, type TaskStatus } from "./crmApi";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

/** Convert an ISO timestamp to the value a datetime-local input expects. */
function toLocalInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function TaskFormDialog({ open, onOpenChange, task, contacts, members, defaultContactId, onSubmit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task?: CRMTask | null;
  contacts: CRMContact[];
  members: CRMMember[];
  defaultContactId?: number | null;
  onSubmit: (values: TaskInput) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [contactId, setContactId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [status, setStatus] = useState<TaskStatus>("open");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTitle(task?.title ?? "");
    setDescription(task?.description ?? "");
    setContactId(String(task?.contact_id ?? defaultContactId ?? ""));
    setAssigneeId(String(task?.assignee_user_id ?? ""));
    setStatus(task?.status ?? "open");
    setPriority(task?.priority ?? "medium");
    setDue(toLocalInput(task?.due_at ?? null));
  }, [open, task, defaultContactId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        title,
        description,
        contact_id: contactId ? Number(contactId) : null,
        assignee_user_id: assigneeId ? Number(assigneeId) : null,
        status,
        priority,
        due_at: due ? new Date(due).toISOString() : null,
      });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this task.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{task ? "Edit task" : "Create task"}</DialogTitle>
          <DialogDescription>Track a follow-up for your team, optionally linked to a lead.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="task-title">Title</Label><Input id="task-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Call back about pricing" autoFocus /></div>
          <div className="space-y-2"><Label htmlFor="task-description">Description</Label><Textarea id="task-description" rows={3} maxLength={4000} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="task-lead">Lead</Label><select id="task-lead" className={selectClass} value={contactId} onChange={(event) => setContactId(event.target.value)}><option value="">No lead</option>{contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</select></div>
            <div className="space-y-2"><Label htmlFor="task-assignee">Assignee</Label><select id="task-assignee" className={selectClass} value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}><option value="">Unassigned</option>{members.map((member) => <option key={member.id} value={member.id}>{member.email ?? `User ${member.id}`}</option>)}</select></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2"><Label htmlFor="task-status">Status</Label><select id="task-status" className={selectClass} value={status} onChange={(event) => setStatus(event.target.value as TaskStatus)}>{Object.entries(TASK_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            <div className="space-y-2"><Label htmlFor="task-priority">Priority</Label><select id="task-priority" className={selectClass} value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority)}>{Object.entries(TASK_PRIORITY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            <div className="space-y-2"><Label htmlFor="task-due">Due</Label><Input id="task-due" type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} /></div>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{task ? "Save changes" : "Create task"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
