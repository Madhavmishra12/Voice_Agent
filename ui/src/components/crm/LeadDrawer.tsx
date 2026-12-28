"use client";

import { Building2, Mail, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { LeadOrders } from "@/components/orders/LeadOrders";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";

import { type CRMContact, type CRMContactList, type CRMTask, formatDate, stageColor } from "./crmApi";
import { LeadAvatar } from "./LeadsTable";
import { TasksList } from "./TasksPanel";

export function LeadDrawer({ contact, list, tasks, onClose, onStageChange, onSaveNotes, onEdit, onDelete, onCreateTask, taskHandlers }: {
  contact: CRMContact | null;
  list: CRMContactList;
  tasks: CRMTask[];
  onClose: () => void;
  onStageChange: (contact: CRMContact, stage: string) => void;
  onSaveNotes: (contact: CRMContact, notes: string) => Promise<void>;
  onEdit: (contact: CRMContact) => void;
  onDelete: (contact: CRMContact) => void;
  onCreateTask: (contact: CRMContact) => void;
  taskHandlers: { onToggleDone: (task: CRMTask) => void; onEdit: (task: CRMTask) => void; onDelete: (task: CRMTask) => void };
}) {
  const [notes, setNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => { setNotes(contact?.notes ?? ""); }, [contact?.id, contact?.notes]);

  const color = contact ? stageColor(list, contact.stage) : undefined;
  const leadTasks = contact ? tasks.filter((task) => task.contact_id === contact.id) : [];

  return (
    <Sheet open={contact !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {contact && (
          <>
            <SheetHeader className="border-b border-border pb-4">
              <div className="flex items-center gap-3">
                <LeadAvatar name={contact.name} color={color} />
                <div className="min-w-0">
                  <SheetTitle className="truncate">{contact.name}</SheetTitle>
                  <SheetDescription>Lead #{contact.id} · added {formatDate(contact.created_at)}</SheetDescription>
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <Button size="sm" variant="outline" onClick={() => onEdit(contact)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                <Button size="sm" variant="outline" className="text-destructive" onClick={() => onDelete(contact)}><Trash2 className="mr-1 h-3.5 w-3.5" />Delete</Button>
              </div>
            </SheetHeader>

            <div className="space-y-6 px-4 pb-6">
              <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Funnel stage</h4>
                <div className="flex flex-wrap gap-1.5">
                  {list.stages.map((stage) => {
                    const active = stage === contact.stage;
                    const stageHex = stageColor(list, stage);
                    return (
                      <button key={stage} type="button" aria-pressed={active} onClick={() => onStageChange(contact, stage)}
                        className="rounded-full border px-3 py-1 text-xs font-medium transition"
                        style={active ? { backgroundColor: stageHex, borderColor: stageHex, color: "#fff" } : { borderColor: `${stageHex}55`, color: stageHex }}>
                        {stage}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2 text-sm">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Details</h4>
                {contact.phone && <a href={`tel:${contact.phone}`} className="flex items-center gap-2 hover:text-primary"><Phone className="h-4 w-4 text-muted-foreground" />{contact.phone}</a>}
                {contact.email && <a href={`mailto:${contact.email}`} className="flex items-center gap-2 hover:text-primary"><Mail className="h-4 w-4 text-muted-foreground" />{contact.email}</a>}
                {contact.company && <p className="flex items-center gap-2"><Building2 className="h-4 w-4 text-muted-foreground" />{contact.company}</p>}
                <dl className="grid grid-cols-2 gap-3 rounded-lg bg-raised p-3 text-xs">
                  <div><dt className="text-muted-foreground">Owner</dt><dd className="mt-0.5 truncate font-medium">{contact.owner_email ?? "—"}</dd></div>
                  <div><dt className="text-muted-foreground">Source</dt><dd className="mt-0.5 font-medium capitalize">{contact.source}</dd></div>
                  <div><dt className="text-muted-foreground">Calls</dt><dd className="mt-0.5 font-medium">{contact.call_count}</dd></div>
                  <div><dt className="text-muted-foreground">Last call</dt><dd className="mt-0.5 font-medium">{formatDate(contact.last_call_at)}</dd></div>
                </dl>
              </section>

              <LeadOrders contactId={contact.id} />

              <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Notes</h4>
                <Textarea rows={4} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Add context for your team…" aria-label="Lead notes" />
                {notes !== contact.notes && (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setNotes(contact.notes)}>Discard</Button>
                    <Button size="sm" disabled={savingNotes} onClick={async () => { setSavingNotes(true); try { await onSaveNotes(contact, notes); } finally { setSavingNotes(false); } }}>Save notes</Button>
                  </div>
                )}
              </section>

              <section className="space-y-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tasks</h4>
                  <Button size="sm" variant="ghost" onClick={() => onCreateTask(contact)}><Plus className="mr-1 h-3.5 w-3.5" />Add task</Button>
                </div>
                <TasksList compact tasks={leadTasks} onCreate={() => onCreateTask(contact)} {...taskHandlers} />
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
