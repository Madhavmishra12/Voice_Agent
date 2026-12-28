"use client";

import { Info, Loader2, Mail, MessageSquareText, Plus, RefreshCw, Send, User, UserRound } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  channelCampaignApi,
  type InboxChannel,
  type InboxConversation,
  type InboxMessage,
  type InboxStatus,
} from "@/components/channel-campaigns/api";
import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/dateTime";
import { cn } from "@/lib/utils";

const SENDER_LABEL: Record<InboxMessage["sender"], string> = {
  contact: "Lead",
  agent: "AI agent",
  campaign: "Campaign",
  human: "You",
};

const COPY: Record<InboxChannel, { title: string; noun: string; address: string; placeholder: string; empty: string; maxLength: number }> = {
  bulk_email: {
    title: "Email Inbox",
    noun: "email",
    address: "Email address",
    placeholder: "name@example.com",
    empty: "No emails yet. Click New email, or send an email campaign — every email you send shows up here with its replies.",
    maxLength: 20000,
  },
  bulk_sms: {
    title: "SMS Inbox",
    noun: "SMS",
    address: "Mobile number",
    placeholder: "98765 43210",
    empty: "No SMS yet. Click New SMS, or send an SMS campaign — every SMS you send shows up here.",
    maxLength: 1000,
  },
};

/** Inbox for one channel (email or SMS): conversations, messages and replies. */
export function ChannelInbox({ channel }: { channel: InboxChannel }) {
  const copy = COPY[channel];
  const isEmail = channel === "bulk_email";
  const { user, loading: authLoading, getAccessToken, redirectToLogin } = useAuth();
  const timezone = useOrganizationTimezone();
  const [status, setStatus] = useState<InboxStatus | null>(null);
  const [items, setItems] = useState<InboxConversation[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [newTo, setNewTo] = useState("");
  const [newText, setNewText] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasFetched = useRef(false);

  useEffect(() => { if (!authLoading && !user) redirectToLogin(); }, [authLoading, user, redirectToLogin]);

  const loadList = useCallback(async () => {
    try {
      setItems(await channelCampaignApi.inboxConversations(getAccessToken, channel));
    } catch { /* keep the last list while polling */ }
  }, [getAccessToken, channel]);

  const loadOne = useCallback(async (contact: string) => {
    try {
      setMessages(await channelCampaignApi.inboxConversation(getAccessToken, channel, contact));
    } catch { /* keep the last messages while polling */ }
  }, [getAccessToken, channel]);

  useEffect(() => {
    if (authLoading || !user || hasFetched.current) return;
    hasFetched.current = true;
    void (async () => {
      try {
        setStatus(await channelCampaignApi.inboxStatus(getAccessToken, channel));
        await loadList();
      } finally {
        setLoading(false);
      }
    })();
  }, [authLoading, user, getAccessToken, channel, loadList]);

  // Email replies are checked on the server at most once a minute.
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      void loadList();
      if (selected) void loadOne(selected);
    }, isEmail ? 30000 : 10000);
    return () => clearInterval(timer);
  }, [user, selected, isEmail, loadList, loadOne]);

  useEffect(() => { if (selected) void loadOne(selected); }, [selected, loadOne]);
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ block: "end" }); }, [messages.length]);

  const send = async (to: string, text: string, subject?: string) => {
    const sent = await channelCampaignApi.inboxReply(getAccessToken, channel, to, text, subject);
    await loadList();
    return sent;
  };

  const reply = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !draft.trim()) return;
    setSending(true);
    try {
      setMessages(await send(selected, draft.trim()));
      setDraft("");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not send.");
    } finally {
      setSending(false);
    }
  };

  const startNew = async (event: FormEvent) => {
    event.preventDefault();
    const to = isEmail ? newTo.trim().toLowerCase() : newTo.replace(/\D/g, "");
    if (!to || !newText.trim()) return;
    setSending(true);
    try {
      const sent = await send(to, newText.trim(), isEmail ? newSubject.trim() : undefined);
      setSelected(!isEmail && to.length === 10 ? `91${to}` : to);
      setMessages(sent);
      setNewOpen(false);
      setNewTo("");
      setNewText("");
      setNewSubject("");
      toast.success(isEmail ? "Email sent" : "SMS sent");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not send.");
    } finally {
      setSending(false);
    }
  };

  const label = (contact: string) => (isEmail ? contact : `+${contact}`);
  const current = items.find((item) => item.contact === selected);
  const Icon = isEmail ? Mail : MessageSquareText;

  if (authLoading || loading) {
    return <PageLayout title={copy.title}><div className="flex items-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div></PageLayout>;
  }

  return (
    <PageLayout title={copy.title} description={`Every ${copy.noun} you send to your leads, in one place${isEmail ? ", with their replies" : ""}.`}>
      {!status?.connected ? (
        <div className="rounded-2xl border border-border bg-card p-8 text-center">
          <Icon className="mx-auto mb-3 h-8 w-8 text-primary" />
          <p className="font-semibold">Connect {isEmail ? "email" : "SMS"} first</p>
          <p className="mt-1 text-sm text-muted-foreground">Add your {isEmail ? "email account" : "Fast2SMS key"} on the Connection page, then come back here.</p>
          <Button asChild className="mt-4"><Link href="/campaigns/channels?tab=connections">Open connections</Link></Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"><Icon className="h-5 w-5" /></span>
            <div className="min-w-0">
              <p className="font-semibold">{status.display_name || (isEmail ? "Email" : "SMS")}</p>
              <p className="flex items-center gap-1 text-muted-foreground"><Info className="h-3.5 w-3.5 shrink-0" />{status.note}</p>
            </div>
          </div>

          <div className="grid min-h-[560px] overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-[340px_1fr]">
            <aside className="border-b border-border md:border-b-0 md:border-r">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <p className="text-sm font-semibold">Conversations ({items.length})</p>
                <div className="flex items-center gap-1">
                  <Button size="sm" className="h-8" onClick={() => setNewOpen(true)}><Plus className="mr-1 h-3.5 w-3.5" />New {copy.noun}</Button>
                  <Button variant="ghost" size="icon" aria-label="Refresh" className="h-8 w-8" onClick={() => void loadList()}><RefreshCw className="h-4 w-4" /></Button>
                </div>
              </div>
              <div className="max-h-[520px] overflow-y-auto">
                {items.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">{copy.empty}</p>
                ) : items.map((item) => (
                  <button
                    key={item.contact}
                    type="button"
                    onClick={() => setSelected(item.contact)}
                    className={cn("flex w-full items-start gap-3 border-b border-border px-4 py-3 text-left transition-colors hover:bg-raised/60", selected === item.contact && "bg-raised")}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-primary"><UserRound className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{item.contact_name || label(item.contact)}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{formatDateTime(item.last_at, timezone)}</span>
                      </span>
                      {isEmail && item.last_subject && <span className="block truncate text-xs font-medium text-foreground/80">{item.last_subject}</span>}
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.last_direction === "out" ? `${SENDER_LABEL[item.last_sender as InboxMessage["sender"]] ?? "You"}: ` : ""}{item.last_message}
                      </span>
                    </span>
                    {item.last_direction === "in" && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="New reply" />}
                  </button>
                ))}
              </div>
            </aside>

            <section className="flex min-h-[560px] flex-col">
              {!selected ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"><Icon className="h-8 w-8" />Pick a conversation to read it.</div>
              ) : (
                <>
                  <div className="border-b border-border px-4 py-3">
                    <p className="font-semibold">{current?.contact_name || label(selected)}</p>
                    <p className="text-xs text-muted-foreground">{label(selected)}</p>
                  </div>
                  <div className="flex-1 space-y-3 overflow-y-auto bg-background/40 p-4" style={{ maxHeight: 440 }}>
                    {messages.map((message) => (
                      <div key={message.id} className={cn("flex", message.direction === "out" ? "justify-end" : "justify-start")}>
                        <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-sm", message.direction === "out" ? "bg-primary/15 text-foreground" : "bg-raised text-foreground")}>
                          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                            <User className="h-3 w-3" />{SENDER_LABEL[message.sender]} · {formatDateTime(message.created_at, timezone)}
                          </p>
                          {message.subject && <p className="mb-1 font-semibold">{message.subject}</p>}
                          <p className="whitespace-pre-wrap">{message.body}</p>
                        </div>
                      </div>
                    ))}
                    <div ref={bottomRef} />
                  </div>
                  <form onSubmit={(event) => void reply(event)} className="flex items-end gap-2 border-t border-border p-3">
                    {isEmail ? (
                      <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a reply…" aria-label="Reply" rows={3} maxLength={copy.maxLength} disabled={sending} />
                    ) : (
                      <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write an SMS…" aria-label="Reply" maxLength={copy.maxLength} disabled={sending} />
                    )}
                    <Button type="submit" disabled={sending || !draft.trim()}>{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}<span className="sr-only">Send</span></Button>
                  </form>
                </>
              )}
            </section>
          </div>
        </div>
      )}

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={(event) => void startNew(event)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>New {copy.noun}</DialogTitle>
              <DialogDescription>
                {isEmail ? "Sent from your connected email account. Replies show up in this inbox." : "Sent through Fast2SMS. Each SMS is charged by Fast2SMS."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="inbox-to">{copy.address}</Label>
              <Input id="inbox-to" type={isEmail ? "email" : "tel"} required value={newTo} onChange={(event) => setNewTo(event.target.value)} placeholder={copy.placeholder} />
            </div>
            {isEmail && (
              <div className="space-y-2">
                <Label htmlFor="inbox-subject">Subject</Label>
                <Input id="inbox-subject" required maxLength={300} value={newSubject} onChange={(event) => setNewSubject(event.target.value)} placeholder="Let AI follow up with every lead — Fcoused" />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="inbox-text">Message</Label>
              <Textarea id="inbox-text" required rows={isEmail ? 8 : 4} maxLength={copy.maxLength} value={newText} onChange={(event) => setNewText(event.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={sending || !newTo.trim() || !newText.trim() || (isEmail && !newSubject.trim())}>{sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Send</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
