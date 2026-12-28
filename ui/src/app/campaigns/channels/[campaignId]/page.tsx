"use client";

import { ArrowLeft, CalendarClock, Loader2, Pause, Pencil, PhoneCall, Rocket, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { getWorkflowsSummaryApiV1WorkflowSummaryGet } from "@/client/sdk.gen";
import { type ChannelCampaign, channelCampaignApi, type ChannelConnection, channelTitle, type Delivery, objectiveTitle, STATUS_STYLES, totals } from "@/components/channel-campaigns/api";
import { CampaignFormDialog } from "@/components/channel-campaigns/CampaignFormDialog";
import { ChannelMark } from "@/components/channel-campaigns/ChannelMark";
import { crmApi } from "@/components/crm/crmApi";
import { PageShell } from "@/components/layout/PageShell";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const DELIVERY_STYLES: Record<string, string> = {
  sent: "text-emerald-600 dark:text-emerald-400",
  failed: "text-destructive",
  pending: "text-muted-foreground",
  skipped: "text-amber-600 dark:text-amber-400",
};

export default function ChannelCampaignDetailPage() {
  const params = useParams<{ campaignId: string }>();
  const campaignId = Number(params.campaignId);
  const router = useRouter();
  const { user, loading: authLoading, getAccessToken, redirectToLogin } = useAuth();

  const [campaign, setCampaign] = useState<ChannelCampaign | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [channels, setChannels] = useState<ChannelConnection[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [agents, setAgents] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => { if (!authLoading && !user) redirectToLogin(); }, [authLoading, user, redirectToLogin]);

  const load = useCallback(async () => {
    const [detail, sends] = await Promise.all([channelCampaignApi.get(getAccessToken, campaignId), channelCampaignApi.deliveries(getAccessToken, campaignId)]);
    setCampaign(detail);
    setDeliveries(sends);
  }, [getAccessToken, campaignId]);

  useEffect(() => {
    if (authLoading || !user || !Number.isInteger(campaignId)) return;
    setLoading(true);
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load this campaign.")).finally(() => setLoading(false));
    void channelCampaignApi.listChannels(getAccessToken).then(setChannels).catch(() => setChannels([]));
    void crmApi.listContacts(getAccessToken, { limit: 1 }).then((data) => setStages(data.stages)).catch(() => setStages([]));
    void getWorkflowsSummaryApiV1WorkflowSummaryGet({ query: { status: "active" } }).then((response) => setAgents(response.data?.map((workflow) => ({ id: workflow.id, name: workflow.name })) ?? []));
  }, [authLoading, user, campaignId, load, getAccessToken]);

  // Refresh progress while the campaign is sending.
  useEffect(() => {
    if (campaign?.status !== "running") return;
    const timer = setInterval(() => { void load().catch(() => undefined); }, 5000);
    return () => clearInterval(timer);
  }, [campaign?.status, load]);

  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    setError(null);
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Something went wrong."); } finally { setBusy(null); }
  };

  const startVoiceCalls = () => act("voice", async () => {
    const source = await channelCampaignApi.voiceSource(getAccessToken, campaignId);
    if (!source.workflow_id) throw new Error("Choose a voice agent for this campaign first (Edit → Voice agent).");
    sessionStorage.setItem("fcoused-onboarding-campaign", JSON.stringify({
      workflow_id: source.workflow_id,
      contact_file: source.contact_file,
      business_name: source.campaign_name,
      campaign_name: source.campaign_name,
    }));
    router.push("/campaigns/new?onboarding=1");
  });

  if (loading) return <PageShell><div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div></PageShell>;
  if (!campaign) return <PageShell><p className="py-24 text-center text-sm text-muted-foreground">{error ?? "Campaign not found."}</p></PageShell>;

  const connected = new Set(channels.filter((channel) => channel.connected).map((channel) => channel.id as string));
  const sendChannels = campaign.channels.filter((id) => id !== "voice_call");
  const missing = sendChannels.filter((id) => !connected.has(id));
  const sum = totals(campaign.stats);
  const canLaunch = ["draft", "paused", "failed"].includes(campaign.status) && sendChannels.length > 0;
  const agentName = agents.find((agent) => agent.id === campaign.workflow_id)?.name;

  return (
    <PageShell>
      <Link href="/campaigns/channels" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />All campaigns</Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3"><h1 className="truncate text-3xl font-bold">{campaign.name}</h1><span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", STATUS_STYLES[campaign.status])}>{campaign.status}</span></div>
          <p className="mt-1 text-muted-foreground">{objectiveTitle(campaign.objective)} · {campaign.audience === "crm_stage" ? `Leads in “${campaign.audience_stage}”` : "All CRM leads"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {campaign.channels.includes("voice_call") && <Button variant="outline" disabled={busy !== null} onClick={() => void startVoiceCalls()}>{busy === "voice" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PhoneCall className="mr-1 h-4 w-4" />}Start voice calls</Button>}
          {campaign.status === "running"
            ? <Button variant="outline" disabled={busy !== null} onClick={() => void act("pause", async () => setCampaign(await channelCampaignApi.pause(getAccessToken, campaignId)))}><Pause className="mr-1 h-4 w-4" />Pause</Button>
            : canLaunch && <Button disabled={busy !== null || missing.length > 0} onClick={() => void act("launch", async () => { await channelCampaignApi.launch(getAccessToken, campaignId); await load(); })}>{busy === "launch" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Rocket className="mr-1 h-4 w-4" />}{campaign.status === "draft" ? "Launch" : "Resume"}</Button>}
          {campaign.status !== "running" && <Button variant="outline" size="icon" aria-label="Edit campaign" onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /></Button>}
          {campaign.status !== "running" && <Button variant="outline" size="icon" aria-label="Delete campaign" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /></Button>}
        </div>
      </div>

      {missing.length > 0 && campaign.status !== "completed" && (
        <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          <p className="font-medium">Connect {missing.map(channelTitle).join(", ")} before launching.</p>
          <Link href="/campaigns/channels?tab=connections" className="mt-1 inline-block font-medium text-primary underline">Open connections</Link>
        </div>
      )}
      {(error || campaign.last_error) && <p role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error ?? campaign.last_error}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[["Sent", sum.sent, "text-emerald-600 dark:text-emerald-400"], ["Pending", sum.pending, ""], ["Failed", sum.failed, "text-destructive"], ["Skipped", sum.skipped, "text-amber-600 dark:text-amber-400"]].map(([label, value, color]) => (
          <div key={label as string} className="rounded-2xl border border-border bg-card p-4"><p className="text-sm text-muted-foreground">{label}</p><p className={cn("text-2xl font-semibold", color as string)}>{value}</p></div>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Channels</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {campaign.channels.map((id) => {
              const stat = campaign.stats[id] ?? {};
              return (
                <div key={id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-raised"><ChannelMark id={id} className="h-6 w-6" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{channelTitle(id)}</p>
                    <p className="text-xs text-muted-foreground">
                      {id === "voice_call" ? (agentName ? `Agent: ${agentName}` : "Choose an agent, then start voice calls")
                        : !connected.has(id) ? "Not connected"
                          : Object.keys(stat).length ? Object.entries(stat).map(([status, count]) => `${count} ${status}`).join(" · ") : "Connected · ready"}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <h2 className="pt-2 text-lg font-semibold">Send log</h2>
          {deliveries.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">Nothing sent yet. Sends appear here after you launch.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-2.5 font-medium">Channel</th><th className="px-4 py-2.5 font-medium">To</th><th className="px-4 py-2.5 font-medium">Status</th><th className="px-4 py-2.5 font-medium">When</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {deliveries.map((delivery) => (
                    <tr key={delivery.id}>
                      <td className="px-4 py-2.5"><span className="flex items-center gap-2"><ChannelMark id={delivery.channel} className="h-4 w-4" />{channelTitle(delivery.channel)}</span></td>
                      <td className="px-4 py-2.5">{delivery.contact_id ? <><span className="font-medium">{delivery.contact_name ?? "Lead"}</span><span className="block text-xs text-muted-foreground">{delivery.recipient ?? "—"}</span></> : <span className="text-muted-foreground">Public post</span>}</td>
                      <td className="px-4 py-2.5"><span className={cn("font-medium capitalize", DELIVERY_STYLES[delivery.status])}>{delivery.status}</span>{delivery.error && <span className="block max-w-xs text-xs text-muted-foreground">{delivery.error}</span>}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{delivery.sent_at ? new Date(delivery.sent_at).toLocaleString() : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-4">
            <h3 className="text-sm font-semibold">Message</h3>
            {campaign.email_subject && <p className="mt-2 text-xs text-muted-foreground">Subject: <span className="text-foreground">{campaign.email_subject}</span></p>}
            <p className="mt-2 whitespace-pre-wrap text-sm">{campaign.message || <span className="text-muted-foreground">No message yet.</span>}</p>
            {campaign.image_url && <p className="mt-2 truncate text-xs text-muted-foreground">Image: {campaign.image_url}</p>}
          </div>
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-sm">
            <h3 className="font-semibold">Schedule</h3>
            <p className="flex items-center gap-2 text-muted-foreground"><CalendarClock className="h-4 w-4" />{campaign.start_date ? `From ${campaign.start_date}, ` : ""}{campaign.window_start}–{campaign.window_end} ({campaign.timezone})</p>
            <p className="flex items-center gap-2 text-muted-foreground"><Users className="h-4 w-4" />Up to {campaign.daily_limit} leads per day</p>
            <p className="pt-1 text-xs text-muted-foreground">Social posts publish once at launch. Lead messages send in batches during these hours.</p>
          </div>
        </aside>
      </div>

      <CampaignFormDialog open={editing} onOpenChange={setEditing} campaign={campaign} stages={stages} agents={agents}
        onSubmit={async (values) => { setCampaign(await channelCampaignApi.update(getAccessToken, campaignId, values)); }} />

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete {campaign.name}?</AlertDialogTitle><AlertDialogDescription>This permanently removes the campaign and its send log. It cannot be undone.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void act("delete", async () => { await channelCampaignApi.remove(getAccessToken, campaignId); router.push("/campaigns/channels"); })}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}
