"use client";

import { Mail, MoreVertical, Pencil, Phone, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import { type CRMContact, type CRMContactList, formatDate, initials, stageColor } from "./crmApi";

export function StageBadge({ list, stage }: { list: Pick<CRMContactList, "stages" | "stage_colors">; stage: string }) {
  const color = stageColor(list, stage);
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ backgroundColor: `${color}1f`, color }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {stage}
    </span>
  );
}

export function LeadAvatar({ name, color }: { name: string; color?: string }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold" style={{ backgroundColor: `${color ?? "#f97316"}22`, color: color ?? "#f97316" }}>
      {initials(name)}
    </span>
  );
}

export function LeadsTable({ data, viewerEmail, onOpen, onEdit, onDelete, onStageChange }: {
  data: CRMContactList;
  viewerEmail: string | null;
  onOpen: (contact: CRMContact) => void;
  onEdit: (contact: CRMContact) => void;
  onDelete: (contact: CRMContact) => void;
  onStageChange: (contact: CRMContact, stage: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">Lead</th>
            <th className="px-4 py-3 font-medium">Contact</th>
            <th className="px-4 py-3 font-medium">Company</th>
            <th className="px-4 py-3 font-medium">Stage</th>
            <th className="px-4 py-3 font-medium">Owner</th>
            <th className="px-4 py-3 font-medium">Calls</th>
            <th className="px-4 py-3 font-medium">Created</th>
            <th className="w-12 px-4 py-3"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {data.contacts.map((contact) => (
            <tr key={contact.id} className="cursor-pointer hover:bg-accent/40" onClick={() => onOpen(contact)}>
              <td className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <LeadAvatar name={contact.name} color={stageColor(data, contact.stage)} />
                  <div className="min-w-0"><p className="truncate font-medium">{contact.name}</p><p className="text-xs text-muted-foreground">#{contact.id} · {contact.source}</p></div>
                </div>
              </td>
              <td className="px-4 py-3 text-muted-foreground">
                <div className="space-y-1 text-xs">
                  {contact.phone && <span className="flex items-center gap-1.5"><Phone className="h-3 w-3" />{contact.phone}</span>}
                  {contact.email && <span className="flex items-center gap-1.5"><Mail className="h-3 w-3" />{contact.email}</span>}
                </div>
              </td>
              <td className="px-4 py-3 text-muted-foreground">{contact.company || "—"}</td>
              <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                <div className="relative inline-flex">
                  <StageBadge list={data} stage={contact.stage} />
                  <select aria-label={`Stage for ${contact.name}`} value={contact.stage} onChange={(event) => onStageChange(contact, event.target.value)} className="absolute inset-0 cursor-pointer opacity-0">
                    {data.stages.map((stage) => <option key={stage} value={stage}>{stage}</option>)}
                  </select>
                </div>
              </td>
              <td className="px-4 py-3 text-muted-foreground">{contact.owner_email && viewerEmail && contact.owner_email.toLowerCase() === viewerEmail.toLowerCase() ? "You" : contact.owner_email || "—"}</td>
              <td className="px-4 py-3 text-muted-foreground">{contact.call_count}{contact.last_call_at && <span className="block text-xs">Last {formatDate(contact.last_call_at)}</span>}</td>
              <td className="px-4 py-3 text-muted-foreground">{formatDate(contact.created_at)}</td>
              <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Actions for ${contact.name}`}><MoreVertical className="h-4 w-4" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onEdit(contact)}><Pencil className="mr-2 h-4 w-4" />Edit</DropdownMenuItem>
                    <DropdownMenuItem className="text-destructive" onClick={() => onDelete(contact)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
