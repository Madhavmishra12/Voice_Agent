"use client";

import { CheckCircle2, CircleAlert, ExternalLink, Loader2, Plug, QrCode, Send, ShieldCheck, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { ChannelCheck, ChannelConnection, WhatsAppQrState } from "./api";
import { ChannelMark } from "./ChannelMark";
import { WhatsAppQrDialog } from "./WhatsAppQrDialog";

const CHECKABLE = new Set(["bulk_sms", "whatsapp", "bulk_email"]);
const TESTABLE = new Set(["bulk_sms", "whatsapp", "bulk_email"]);

/** Where to get each channel's keys, shown in the connect dialog. */
const SETUP_GUIDES: Record<string, { steps: string[]; link: { href: string; label: string } }> = {
  whatsapp: {
    steps: [
      "Create a free Meta Business account and a Meta developer app (type: Business).",
      "In the app, add the WhatsApp product. API Setup shows a free test number, its Phone number ID and a 24-hour token.",
      "Add your own business number there when ready. It must not be in use on the WhatsApp app.",
      "For a token that does not expire: Business settings → System users → Generate token with whatsapp_business_messaging.",
      "To message leads who have not written to you in the last 24 hours, create a message template in WhatsApp Manager and enter its name below.",
    ],
    link: { href: "https://developers.facebook.com/apps", label: "Open Meta for Developers" },
  },
  bulk_sms: {
    steps: [
      "Fast2SMS → Settings → API Key → copy the Authorization Key.",
      "Fast2SMS turns on API sending only after one recharge of ₹100 or more (free sign-up credit does not count).",
      "Quick SMS needs no DLT but is costly (about ₹7 per SMS, see Fast2SMS → API Key) and uses a numeric sender. Use it for testing.",
      "For campaigns use DLT (about ₹0.25 per SMS): finish DLT registration, add your sender name (e.g. GROWQR) and template in Fast2SMS → DLT Manager, then fill both DLT fields.",
    ],
    link: { href: "https://www.fast2sms.com/app/settings/api-key", label: "Open Fast2SMS API Key settings" },
  },
  bulk_email: {
    steps: [
      "Gmail / Google Workspace (free, for testing): host smtp.gmail.com, port 587, username = your full email. Turn on 2-Step Verification, then create an App password and paste it as the password (not your normal password). Limit: about 500 emails a day (2,000 on Workspace).",
      "Brevo (free 300 emails a day): host smtp-relay.brevo.com, port 587. Username and SMTP key are under Brevo → SMTP & API.",
      "Amazon SES (cheapest for big campaigns, about $0.10 per 1,000): host email-smtp.<region>.amazonaws.com, port 587, with SES SMTP credentials. Verify your domain first.",
      "For bulk sending, use a from address on your own domain and add SPF and DKIM records, or emails land in spam.",
    ],
    link: { href: "https://myaccount.google.com/apppasswords", label: "Create a Gmail app password" },
  },
};

export function ConnectionsPanel({ channels, onSave, onDisconnect, onCheck, onTest, whatsappQr }: {
  channels: ChannelConnection[];
  onSave: (channel: string, body: { display_name: string; config: Record<string, string> }) => Promise<void>;
  onDisconnect: (channel: string) => Promise<void>;
  onCheck?: (channel: string) => Promise<ChannelCheck>;
  onTest?: (channel: string, body: { to: string; message: string }) => Promise<ChannelCheck>;
  /** Link WhatsApp by QR code through the local bridge. */
  whatsappQr?: { start: () => Promise<WhatsAppQrState>; status: () => Promise<WhatsAppQrState>; onLinked: () => void };
}) {
  const [editing, setEditing] = useState<ChannelConnection | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [testing, setTesting] = useState<ChannelConnection | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, ChannelCheck>>({});

  const check = async (channel: string) => {
    if (!onCheck) return;
    setChecking(channel);
    try {
      const result = await onCheck(channel);
      setResults((current) => ({ ...current, [channel]: result }));
    } catch (cause) {
      setResults((current) => ({ ...current, [channel]: { ok: false, detail: cause instanceof Error ? cause.message : "Could not check this connection." } }));
    } finally {
      setChecking(null);
    }
  };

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
            {results[channel.id] && (
              <p role="status" className={`flex items-start gap-1.5 text-xs ${results[channel.id].ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>
                {results[channel.id].ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
                {results[channel.id].detail}
              </p>
            )}
            <div className="mt-auto flex flex-wrap gap-2">
              <Button size="sm" variant={channel.connected ? "outline" : "default"} onClick={() => setEditing(channel)}>{channel.connected ? "Edit" : "Connect"}</Button>
              {channel.id === "whatsapp" && whatsappQr && !channel.connected && (
                <Button size="sm" variant="outline" onClick={() => setQrOpen(true)}><QrCode className="mr-1.5 h-3.5 w-3.5" />Scan QR</Button>
              )}
              {channel.connected && onCheck && CHECKABLE.has(channel.id) && (
                <Button size="sm" variant="outline" onClick={() => void check(channel.id)} disabled={checking === channel.id}>
                  {checking === channel.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />}Check
                </Button>
              )}
              {channel.connected && onTest && TESTABLE.has(channel.id) && (
                <Button size="sm" variant="outline" onClick={() => setTesting(channel)}><Send className="mr-1.5 h-3.5 w-3.5" />Send test</Button>
              )}
              {channel.connected && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void onDisconnect(channel.id)}>Disconnect</Button>}
            </div>
          </div>
        ))}
      </div>
      <ConnectionDialog channel={editing} onClose={() => setEditing(null)} onSave={onSave} />
      {whatsappQr && (
        <WhatsAppQrDialog open={qrOpen} onClose={() => setQrOpen(false)} start={whatsappQr.start} status={whatsappQr.status} onLinked={whatsappQr.onLinked} />
      )}
      {onTest && (
        <TestMessageDialog
          channel={testing}
          onClose={() => setTesting(null)}
          onTest={onTest}
          onResult={(channel, result) => setResults((current) => ({ ...current, [channel]: result }))}
        />
      )}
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
        {SETUP_GUIDES[channel.id] && (
          <div className="rounded-xl border border-border bg-raised p-4 text-sm">
            <p className="mb-2 font-medium text-foreground">Where to get these</p>
            <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
              {SETUP_GUIDES[channel.id].steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <a href={SETUP_GUIDES[channel.id].link.href} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 font-medium text-primary underline">
              {SETUP_GUIDES[channel.id].link.label}<ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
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

function TestMessageDialog({ channel, onClose, onTest, onResult }: {
  channel: ChannelConnection | null;
  onClose: () => void;
  onTest: (channel: string, body: { to: string; message: string }) => Promise<ChannelCheck>;
  onResult: (channel: string, result: ChannelCheck) => void;
}) {
  const [to, setTo] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<ChannelCheck | null>(null);

  useEffect(() => {
    setTo("");
    setMessage("");
    setResult(null);
  }, [channel]);

  if (!channel) return null;
  const isEmail = channel.id === "bulk_email";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true);
    try {
      const outcome = await onTest(channel.id, { to, message });
      setResult(outcome);
      onResult(channel.id, outcome);
    } catch (cause) {
      setResult({ ok: false, detail: cause instanceof Error ? cause.message : "Could not send the test message." });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ChannelMark id={channel.id} className="h-6 w-6" />Send a test {channel.title} message</DialogTitle>
          <DialogDescription>
            {channel.id === "whatsapp"
              ? "Sends your approved template if one is set; otherwise free text, which only reaches numbers that messaged you in the last 24 hours."
              : channel.id === "bulk_sms" ? "Sends one SMS from your Fast2SMS wallet." : "Sends one email from your connected account."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="test-to">{isEmail ? "Send to email" : "Send to number"}</Label>
            <Input id="test-to" required value={to} onChange={(event) => setTo(event.target.value)} placeholder={isEmail ? "you@example.com" : "+91 98765 43210"} type={isEmail ? "email" : "tel"} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="test-message">{channel.id === "bulk_sms" ? "Message (or DLT variable values, separated by |)" : "Message"}</Label>
            <Input id="test-message" maxLength={1600} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Test message from your Fcoused workspace." />
          </div>
          {result && (
            <p role="status" className={`text-sm ${result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}>{result.detail}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={sending || !to.trim()}>{sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Send test</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
