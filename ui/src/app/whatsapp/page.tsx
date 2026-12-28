"use client";

import { Bot, Loader2, MessageCircle, Plus, QrCode, RefreshCw, Send, User, UserRound } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { getWorkflowsSummaryApiV1WorkflowSummaryGet } from "@/client/sdk.gen";
import {
  channelCampaignApi,
  type ChannelConnection,
  type WhatsAppAgentSettings,
  type WhatsAppConversation,
  type WhatsAppMessage,
  type WhatsAppReplyTo,
} from "@/components/channel-campaigns/api";
import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/dateTime";
import { cn } from "@/lib/utils";

const SENDER_LABEL: Record<WhatsAppMessage["sender"], string> = {
  contact: "Lead",
  agent: "AI agent",
  campaign: "Campaign",
  human: "You",
};

export default function WhatsAppInboxPage() {
  const { user, loading: authLoading, getAccessToken, redirectToLogin } = useAuth();
  const timezone = useOrganizationTimezone();
  const [connection, setConnection] = useState<ChannelConnection | null>(null);
  const [settings, setSettings] = useState<WhatsAppAgentSettings>({ auto_reply: false, reply_agent_id: null, reply_to: "leads" });
  const [agents, setAgents] = useState<{ id: number; name: string }[]>([]);
  const [chats, setChats] = useState<WhatsAppConversation[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [newTo, setNewTo] = useState("");
  const [newText, setNewText] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const hasFetched = useRef(false);

  useEffect(() => { if (!authLoading && !user) redirectToLogin(); }, [authLoading, user, redirectToLogin]);

  const loadChats = useCallback(async () => {
    try {
      setChats(await channelCampaignApi.whatsappConversations(getAccessToken));
    } catch { /* keep the last list while polling */ }
  }, [getAccessToken]);

  const loadChat = useCallback(async (phone: string) => {
    try {
      setMessages(await channelCampaignApi.whatsappChat(getAccessToken, phone));
    } catch { /* keep the last messages while polling */ }
  }, [getAccessToken]);

  useEffect(() => {
    if (authLoading || !user || hasFetched.current) return;
    hasFetched.current = true;
    void (async () => {
      try {
        const [channels, current] = await Promise.all([
          channelCampaignApi.listChannels(getAccessToken),
          channelCampaignApi.whatsappSettings(getAccessToken),
        ]);
        setConnection(channels.find((c) => c.id === "whatsapp") ?? null);
        setSettings(current);
        const response = await getWorkflowsSummaryApiV1WorkflowSummaryGet({ query: { status: "active" } });
        setAgents(response.data?.map((w) => ({ id: w.id, name: w.name })) ?? []);
        await loadChats();
      } finally {
        setLoading(false);
      }
    })();
  }, [authLoading, user, getAccessToken, loadChats]);

  // Live updates: new messages and agent replies arrive every few seconds.
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      void loadChats();
      if (selected) void loadChat(selected);
    }, 4000);
    return () => clearInterval(timer);
  }, [user, selected, loadChats, loadChat]);

  useEffect(() => { if (selected) void loadChat(selected); }, [selected, loadChat]);
  useEffect(() => { bottomRef.current?.scrollIntoView?.({ block: "end" }); }, [messages.length]);

  const saveSettings = async (next: WhatsAppAgentSettings) => {
    setSavingSettings(true);
    try {
      const toggled = next.auto_reply !== settings.auto_reply;
      setSettings(await channelCampaignApi.saveWhatsappSettings(getAccessToken, next));
      toast.success(
        toggled
          ? next.auto_reply ? "AI auto-reply is on" : "AI auto-reply is off"
          : next.reply_to !== settings.reply_to
            ? next.reply_to === "leads" ? "The agent now replies to leads only" : "The agent now replies to everyone"
            : "Reply agent saved",
      );
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not save WhatsApp settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const reply = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !draft.trim()) return;
    setSending(true);
    try {
      setMessages(await channelCampaignApi.whatsappReply(getAccessToken, selected, draft.trim()));
      setDraft("");
      void loadChats();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not send the reply.");
    } finally {
      setSending(false);
    }
  };

  const startChat = async (event: FormEvent) => {
    event.preventDefault();
    const phone = newTo.replace(/\D/g, "");
    if (!phone || !newText.trim()) return;
    setSending(true);
    try {
      const sent = await channelCampaignApi.whatsappReply(getAccessToken, phone, newText.trim());
      await loadChats();
      // The server stores numbers with country code (10-digit Indian mobiles get 91).
      const stored = phone.length === 10 ? `91${phone}` : phone;
      setSelected(stored);
      setMessages(sent);
      setNewOpen(false);
      setNewTo("");
      setNewText("");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not send the message.");
    } finally {
      setSending(false);
    }
  };

  const linked = connection?.connected && connection.provider.startsWith("WhatsApp Web");
  const chat = chats.find((c) => c.contact_phone === selected);

  if (authLoading || loading) {
    return <PageLayout title="WhatsApp Inbox"><div className="flex items-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div></PageLayout>;
  }

  return (
    <PageLayout title="WhatsApp Inbox" description="Every WhatsApp chat with your leads. Turn on AI auto-reply and your agent answers questions using its prompt and knowledge base.">
      {!linked ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary"><QrCode className="h-7 w-7" /></span>
          <p className="mt-4 font-semibold">Link WhatsApp first</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Scan the QR code with WhatsApp on your phone to start receiving and answering chats here.</p>
          <Button asChild className="mt-4"><Link href="/campaigns/channels?channel=whatsapp&tab=connections">Open WhatsApp connection</Link></Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary"><Bot className="h-5 w-5" /></span>
            <div className="min-w-[200px] flex-1">
              <p className="font-semibold">AI auto-reply</p>
              <p className="text-sm text-muted-foreground">
                {connection?.display_name}. When on, the agent answers{" "}
                {settings.reply_to === "leads"
                  ? "your leads and people you messaged from here. Anyone else shows up here for you to answer."
                  : "every incoming message, including friends and family on this number."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="reply-agent" className="text-sm text-muted-foreground">Agent</Label>
              <Select
                value={settings.reply_agent_id ? String(settings.reply_agent_id) : undefined}
                onValueChange={(value) => void saveSettings({ ...settings, reply_agent_id: Number(value) })}
                disabled={savingSettings}
              >
                <SelectTrigger id="reply-agent" className="w-56"><SelectValue placeholder="Choose an agent" /></SelectTrigger>
                <SelectContent>{agents.map((agent) => <SelectItem key={agent.id} value={String(agent.id)}>{agent.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="reply-to" className="text-sm text-muted-foreground">Reply to</Label>
              <Select
                value={settings.reply_to}
                onValueChange={(value) => void saveSettings({ ...settings, reply_to: value as WhatsAppReplyTo })}
                disabled={savingSettings}
              >
                <SelectTrigger id="reply-to" className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="leads">Leads only</SelectItem>
                  <SelectItem value="everyone">Everyone</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="auto-reply"
                checked={settings.auto_reply}
                disabled={savingSettings || !settings.reply_agent_id}
                onCheckedChange={(checked) => void saveSettings({ ...settings, auto_reply: checked })}
              />
              <Label htmlFor="auto-reply">{settings.auto_reply ? "On" : "Off"}</Label>
            </div>
          </div>

          <div className="grid min-h-[560px] overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-[320px_1fr]">
            <aside className="border-b border-border md:border-b-0 md:border-r">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <p className="text-sm font-semibold">Chats ({chats.length})</p>
                <div className="flex items-center gap-1">
                  <Button size="sm" className="h-8" onClick={() => setNewOpen(true)}><Plus className="mr-1 h-3.5 w-3.5" />New message</Button>
                  <Button variant="ghost" size="icon" aria-label="Refresh chats" className="h-8 w-8" onClick={() => void loadChats()}><RefreshCw className="h-4 w-4" /></Button>
                </div>
              </div>
              <div className="max-h-[520px] overflow-y-auto">
                {chats.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">No chats yet. Click New message to write to a lead, send a WhatsApp campaign, or message {connection?.display_name?.replace("WhatsApp Web · ", "")} from another phone.</p>
                ) : chats.map((item) => (
                  <button
                    key={item.contact_phone}
                    type="button"
                    onClick={() => setSelected(item.contact_phone)}
                    className={cn("flex w-full items-start gap-3 border-b border-border px-4 py-3 text-left transition-colors hover:bg-raised/60", selected === item.contact_phone && "bg-raised")}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-primary"><UserRound className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{item.contact_name || `+${item.contact_phone}`}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{formatDateTime(item.last_at, timezone)}</span>
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{item.last_direction === "out" ? `${SENDER_LABEL[item.last_sender as WhatsAppMessage["sender"]] ?? "You"}: ` : ""}{item.last_message}</span>
                    </span>
                  </button>
                ))}
              </div>
            </aside>

            <section className="flex min-h-[560px] flex-col">
              {!selected ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"><MessageCircle className="h-8 w-8" />Pick a chat to read it.</div>
              ) : (
                <>
                  <div className="border-b border-border px-4 py-3">
                    <p className="font-semibold">{chat?.contact_name || `+${selected}`}</p>
                    <p className="text-xs text-muted-foreground">+{selected}</p>
                  </div>
                  <div className="flex-1 space-y-3 overflow-y-auto bg-background/40 p-4" style={{ maxHeight: 440 }}>
                    {messages.map((message) => (
                      <div key={message.id} className={cn("flex", message.direction === "out" ? "justify-end" : "justify-start")}>
                        <div className={cn("max-w-[75%] rounded-2xl px-3 py-2 text-sm", message.direction === "out" ? "bg-primary/15 text-foreground" : "bg-raised text-foreground")}>
                          <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                            {message.sender === "agent" ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}
                            {SENDER_LABEL[message.sender]} · {formatDateTime(message.created_at, timezone)}
                          </p>
                          <p className="whitespace-pre-wrap">{message.body}</p>
                        </div>
                      </div>
                    ))}
                    <div ref={bottomRef} />
                  </div>
                  <form onSubmit={(event) => void reply(event)} className="flex gap-2 border-t border-border p-3">
                    <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Type a reply as yourself…" aria-label="Reply" maxLength={4000} disabled={sending} />
                    <Button type="submit" disabled={sending || !draft.trim()}>{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}<span className="sr-only">Send</span></Button>
                  </form>
                </>
              )}
            </section>
          </div>
        </div>
      )}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={(event) => void startChat(event)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>New WhatsApp message</DialogTitle>
              <DialogDescription>Starts a chat from your linked number. When the person replies, {settings.auto_reply ? "your AI agent answers automatically" : "you can answer here (AI auto-reply is off)"}.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="new-to">Phone number</Label>
              <Input id="new-to" type="tel" required value={newTo} onChange={(event) => setNewTo(event.target.value)} placeholder="98765 43210 or +91 98765 43210" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-text">Message</Label>
              <Input id="new-text" required maxLength={4000} value={newText} onChange={(event) => setNewText(event.target.value)} placeholder="Hi! This is Vidya from growqr. Any questions? Just reply here." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={sending || !newTo.trim() || !newText.trim()}>{sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}Send</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
