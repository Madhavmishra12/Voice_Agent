"use client";

import { CheckCircle2, CircleAlert, Loader2, Plug } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { ChannelConnection } from "./api";
import { ChannelMark } from "./ChannelMark";

export function ConnectionsPanel({ channels, onSave, onDisconnect }: {
  channels: ChannelConnection[];
  onSave: (channel: string, body: { display_name: string; config: Record<string, string> }) => Promise<void>;
  onDisconnect: (channel: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<ChannelConnection | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-border bg-raised p-4 text-sm leading-6 text-muted-foreground">
        <Plug className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <p>Connect each provider with your own account. Secrets are stored for your workspace only and are never shown again after saving. Voice calls use your <Link href="/telephony-configurations" className="font-medium text-primary underline">telephony settings</Link>.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {channels.map((channel) => (
          <div key={channel.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-raised"><ChannelMark id={channel.id} /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{channel.title}</p>
                <p className="text-xs text-muted-foreground">{channel.provider}</p>
              </div>
              {channel.connected
                ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" />Connected</span>
                : <span className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-xs font-medium text-muted-foreground"><CircleAlert className="h-3.5 w-3.5" />Not connected</span>}
            </div>
            {channel.connected && channel.display_name && <p className="truncate text-sm text-muted-foreground">{channel.display_name}</p>}
            <div className="mt-auto flex gap-2">
              <Button size="sm" variant={channel.connected ? "outline" : "default"} onClick={() => setEditing(channel)}>{channel.connected ? "Edit" : "Connect"}</Button>
              {channel.connected && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void onDisconnect(channel.id)}>Disconnect</Button>}
            </div>
          </div>
        ))}
      </div>
      <ConnectionDialog channel={editing} onClose={() => setEditing(null)} onSave={onSave} />
    </div>
  );
}

function ConnectionDialog({ channel, onClose, onSave }: {
  channel: ChannelConnection | null;
  onClose: () => void;
  onSave: (channel: string, body: { display_name: string; config: Record<string, string> }) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [displayName, setDisplayName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channel) return;
    setError(null);
    setDisplayName(channel.display_name);
    // Secrets come back masked; leave them blank so an untouched field keeps the stored value.
    setValues(Object.fromEntries(channel.fields.map((field) => [field.key, field.secret ? "" : channel.config[field.key] ?? ""])));
  }, [channel]);

  if (!channel) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(channel.id, { display_name: displayName, config: values });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this connection.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ChannelMark id={channel.id} className="h-6 w-6" />Connect {channel.title}</DialogTitle>
          <DialogDescription>{channel.provider}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4" autoComplete="off">
          <div className="space-y-2"><Label htmlFor="conn-name">Label (optional)</Label><Input id="conn-name" maxLength={200} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="e.g. Main business page" /></div>
          {channel.fields.map((field) => {
            const stored = field.secret && channel.config[field.key];
            return (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={`conn-${field.key}`}>{field.label}{!field.required && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
                <Input
                  id={`conn-${field.key}`}
                  type={field.secret ? "password" : "text"}
                  autoComplete={field.secret ? "new-password" : "off"}
                  required={field.required && !stored}
                  value={values[field.key] ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                  placeholder={stored ? `Saved (${stored}) — leave blank to keep` : field.placeholder}
                />
                {field.help && <p className="text-xs text-muted-foreground">{field.help}</p>}
              </div>
            );
          })}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save connection</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
