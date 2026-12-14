"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import type { ContactInput, CRMContact } from "./crmApi";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function LeadFormDialog({ open, onOpenChange, stages, contact, defaultStage, onSubmit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stages: string[];
  /** When set, the dialog edits this lead instead of creating one. */
  contact?: CRMContact | null;
  defaultStage?: string;
  onSubmit: (values: ContactInput) => Promise<void>;
}) {
  const [form, setForm] = useState<ContactInput>({ name: "", phone: "", email: "", company: "", stage: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      name: contact?.name ?? "",
      phone: contact?.phone ?? "",
      email: contact?.email ?? "",
      company: contact?.company ?? "",
      stage: contact?.stage ?? defaultStage ?? stages[0] ?? "",
      notes: contact?.notes ?? "",
    });
  }, [open, contact, defaultStage, stages]);

  const set = (key: keyof ContactInput) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.phone.trim() && !form.email.trim()) {
      setError("Add a phone number or email address so your team can reach this lead.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(form);
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this lead.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{contact ? "Edit lead" : "Create lead"}</DialogTitle>
          <DialogDescription>A phone number or email is required.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="lead-name">Name</Label><Input id="lead-name" required maxLength={160} value={form.name} onChange={set("name")} autoFocus /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="lead-phone">Phone</Label><Input id="lead-phone" maxLength={40} value={form.phone} onChange={set("phone")} placeholder="+91 98765 43210" /></div>
            <div className="space-y-2"><Label htmlFor="lead-email">Email</Label><Input id="lead-email" type="email" maxLength={320} value={form.email} onChange={set("email")} /></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="lead-company">Company</Label><Input id="lead-company" maxLength={160} value={form.company} onChange={set("company")} /></div>
            <div className="space-y-2"><Label htmlFor="lead-stage">Stage</Label><select id="lead-stage" className={selectClass} value={form.stage} onChange={set("stage")}>{stages.map((stage) => <option key={stage} value={stage}>{stage}</option>)}</select></div>
          </div>
          <div className="space-y-2"><Label htmlFor="lead-notes">Notes</Label><Textarea id="lead-notes" rows={3} maxLength={4000} value={form.notes} onChange={set("notes")} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{contact ? "Save changes" : "Create lead"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
