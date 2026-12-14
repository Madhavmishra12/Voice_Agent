"use client";

import { GripVertical, Mail, Phone, Plus } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

import { type CRMContact, type CRMContactList, formatDate, stageColor } from "./crmApi";
import { LeadAvatar } from "./LeadsTable";

/** Kanban view of the lead pipeline; drag a card to another column to move its stage. */
export function FunnelBoard({ data, onOpen, onStageChange, onCreateInStage }: {
  data: CRMContactList;
  onOpen: (contact: CRMContact) => void;
  onStageChange: (contact: CRMContact, stage: string) => void;
  onCreateInStage: (stage: string) => void;
}) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);

  const byStage = new Map<string, CRMContact[]>(data.stages.map((stage) => [stage, []]));
  for (const contact of data.contacts) byStage.get(contact.stage)?.push(contact);

  const drop = (stage: string) => {
    const contact = data.contacts.find((item) => item.id === dragId);
    setDragId(null);
    setOverStage(null);
    if (contact && contact.stage !== stage) onStageChange(contact, stage);
  };

  return (
    <div className="flex gap-4 overflow-x-auto pb-2">
      {data.stages.map((stage) => {
        const color = stageColor(data, stage);
        const cards = byStage.get(stage) ?? [];
        return (
          <section
            key={stage}
            aria-label={`${stage} stage`}
            onDragOver={(event) => { event.preventDefault(); setOverStage(stage); }}
            onDragLeave={() => setOverStage((current) => (current === stage ? null : current))}
            onDrop={(event) => { event.preventDefault(); drop(stage); }}
            className={cn("flex w-72 shrink-0 flex-col rounded-xl border border-t-4 bg-card transition-shadow", overStage === stage && "ring-2 ring-primary/50")}
            style={{ borderTopColor: color, backgroundColor: `${color}0a` }}
          >
            <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3" style={{ backgroundColor: `${color}14` }}>
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 truncate text-sm font-semibold"><span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />{stage}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{cards.length} {cards.length === 1 ? "lead" : "leads"}</p>
              </div>
              <button type="button" onClick={() => onCreateInStage(stage)} aria-label={`Add lead to ${stage}`} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><Plus className="h-4 w-4" /></button>
            </header>
            <div className="flex min-h-40 flex-1 flex-col gap-2 p-3">
              {cards.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border px-3 py-8 text-center text-xs text-muted-foreground">No leads in this stage</div>
              ) : cards.map((contact) => (
                <article
                  key={contact.id}
                  draggable
                  onDragStart={(event) => { setDragId(contact.id); event.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => { setDragId(null); setOverStage(null); }}
                  onClick={() => onOpen(contact)}
                  className={cn("group cursor-pointer rounded-lg border border-border bg-background p-3 shadow-xs transition hover:border-primary/40 hover:shadow-sm", dragId === contact.id && "opacity-50")}
                >
                  <div className="flex items-start gap-2">
                    <LeadAvatar name={contact.name} color={color} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{contact.name}</p>
                      {contact.company && <p className="truncate text-xs text-muted-foreground">{contact.company}</p>}
                    </div>
                    <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" aria-hidden />
                  </div>
                  <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {contact.phone && <p className="flex items-center gap-1.5 truncate"><Phone className="h-3 w-3" />{contact.phone}</p>}
                    {contact.email && <p className="flex items-center gap-1.5 truncate"><Mail className="h-3 w-3" />{contact.email}</p>}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{formatDate(contact.created_at)}</span>
                    <span>{contact.call_count} {contact.call_count === 1 ? "call" : "calls"}</span>
                  </div>
                  {/* Keyboard-accessible alternative to dragging. */}
                  <label className="sr-only" htmlFor={`board-stage-${contact.id}`}>Move {contact.name} to stage</label>
                  <select id={`board-stage-${contact.id}`} className="sr-only" value={contact.stage} onClick={(event) => event.stopPropagation()} onChange={(event) => onStageChange(contact, event.target.value)}>
                    {data.stages.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
