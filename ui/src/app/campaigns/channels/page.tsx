"use client";

import { Loader2, Megaphone, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

import { getWorkflowsSummaryApiV1WorkflowSummaryGet } from "@/client/sdk.gen";
import { type CampaignInput, type ChannelCampaign, channelCampaignApi, type ChannelConnection, channelTitle, objectiveTitle, STATUS_STYLES, totals } from "@/components/channel-campaigns/api";
import { CampaignFormDialog } from "@/components/channel-campaigns/CampaignFormDialog";
import { CampaignsSwitcher } from "@/components/channel-campaigns/CampaignsSwitcher";
import { ChannelMark } from "@/components/channel-campaigns/ChannelMark";
import { ConnectionsPanel } from "@/components/channel-campaigns/ConnectionsPanel";
import { crmApi } from "@/components/crm/crmApi";
import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

function ChannelCampaigns() {
  const { user, loading: authLoading, getAccessToken, redirectToLogin } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = searchParams.get("tab") === "connections" ? "connections" : "campaigns";
  const channelFilter = searchParams.get("channel");
  const channelLabel = channelFilter === "whatsapp" ? "WhatsApp" : channelFilter === "bulk_email" ? "Email" : channelFilter === "bulk_sms" ? "SMS" : null;

  const [campaigns, setCampaigns] = useState<ChannelCampaign[]>([]);
  const [channels, setChannels] = useState<ChannelConnection[]>([]);
  const [stages, setStages] = useState<string[]>([]);
  const [agents, setAgents] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  useEffect(() => { if (!authLoading && !user) redirectToLogin(); }, [authLoading, user, redirectToLogin]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [campaignList, channelList] = await Promise.all([channelCampaignApi.list(getAccessToken), channelCampaignApi.listChannels(getAccessToken)]);
      setCampaigns(campaignList);
      setChannels(channelList);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load campaigns.");
    }
  }, [getAccessToken]);

  useEffect(() => {
    if (authLoading || !user) return;
    setLoading(true);
    void load().finally(() => setLoading(false));
    void crmApi.listContacts(getAccessToken, { limit: 1 }).then((data) => setStages(data.stages)).catch(() => setStages([]));
    void getWorkflowsSummaryApiV1WorkflowSummaryGet({ query: { status: "active" } }).then((response) => setAgents(response.data?.map((workflow) => ({ id: workflow.id, name: workflow.name })) ?? []));
  }, [authLoading, user, load, getAccessToken]);

  const whatsappQr = useMemo(() => ({
    start: () => channelCampaignApi.whatsappQrStart(getAccessToken),
    status: () => channelCampaignApi.whatsappQrStatus(getAccessToken),
    onLinked: () => void load(),
  }), [getAccessToken, load]);

  const setTab = (next: "campaigns" | "connections") => {
    const params = new URLSearchParams();
    if (channelFilter) params.set("channel", channelFilter);
    if (next === "connections") params.set("tab", "connections");
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const visibleCampaigns = channelFilter ? campaigns.filter((campaign) => campaign.channels.includes(channelFilter as never)) : campaigns;

  const connected = new Set(channels.filter((channel) => channel.connected).map((channel) => channel.id));

  return (
    <PageLayout
      title={channelLabel ? `${channelLabel} Agent` : "Campaigns"}
      description={channelLabel ? `${channelLabel} campaigns to your CRM leads, and the ${channelLabel} connection they send from.` : "Reach leads by voice, WhatsApp, email, SMS, Facebook, Instagram and LinkedIn."}
      actions={<Button onClick={() => setFormOpen(true)}><Plus className="mr-1 h-4 w-4" />New campaign</Button>}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CampaignsSwitcher active="channels" />
        <div role="tablist" aria-label="Messaging campaign views" className="inline-flex rounded-xl border border-border p-1">
          {(["campaigns", "connections"] as const).map((id) => (
            <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("rounded-lg px-4 py-1.5 text-sm font-medium capitalize", tab === id ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {id === "connections" ? `Connections (${connected.size}/${channels.length || 6})` : "Campaigns"}
            </button>
          ))}
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
      ) : tab === "connections" ? (
        <ConnectionsPanel
          channels={channels}
          onSave={async (channel, body) => { await channelCampaignApi.saveChannel(getAccessToken, channel, body); await load(); }}
          onCheck={(channel) => channelCampaignApi.checkChannel(getAccessToken, channel)}
          whatsappQr={whatsappQr}
          onTest={(channel, body) => channelCampaignApi.testChannel(getAccessToken, channel, body)}
          onDisconnect={async (channel) => { try { await channelCampaignApi.disconnectChannel(getAccessToken, channel); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not disconnect."); } }}
        />
      ) : visibleCampaigns.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border py-20 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary"><Megaphone className="h-7 w-7" /></span>
          <p className="mt-4 font-semibold">{channelLabel ? `No ${channelLabel} campaigns yet` : "No messaging campaigns yet"}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Create a campaign to message your CRM leads and post to your social accounts.</p>
          <Button className="mt-5" onClick={() => setFormOpen(true)}><Plus className="mr-1 h-4 w-4" />New campaign</Button>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visibleCampaigns.map((campaign) => {
            const sum = totals(campaign.stats);
            const total = sum.pending + sum.sent + sum.failed;
            const missing = campaign.channels.filter((id) => id !== "voice_call" && !connected.has(id as never));
            return (
              <Link key={campaign.id} href={`/campaigns/channels/${campaign.id}`} className="group rounded-2xl border border-border bg-card p-5 transition hover:border-primary/50">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold group-hover:text-primary">{campaign.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{objectiveTitle(campaign.objective)} · {campaign.audience === "crm_stage" ? `Stage: ${campaign.audience_stage}` : "All CRM leads"}{campaign.source === "onboarding" ? " · from setup" : ""}</p>
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize", STATUS_STYLES[campaign.status])}>{campaign.status}</span>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {campaign.channels.map((id) => (
                    <span key={id} title={channelTitle(id)} className="flex items-center gap-1.5 rounded-full border border-border px-2 py-1 text-xs"><ChannelMark id={id} className="h-4 w-4" />{channelTitle(id)}</span>
                  ))}
                </div>
                {total > 0 && (
                  <div className="mt-4 space-y-1.5">
                    <div className="flex h-2 overflow-hidden rounded-full bg-raised">
                      <div className="bg-emerald-500" style={{ width: `${(sum.sent / total) * 100}%` }} />
                      <div className="bg-red-500" style={{ width: `${(sum.failed / total) * 100}%` }} />
                    </div>
                    <p className="text-xs text-muted-foreground">{sum.sent} sent · {sum.failed} failed · {sum.pending} pending{sum.skipped ? ` · ${sum.skipped} skipped` : ""}</p>
                  </div>
                )}
                {missing.length > 0 && campaign.status === "draft" && <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">Connect {missing.map(channelTitle).join(", ")} to launch.</p>}
              </Link>
            );
          })}
        </div>
      )}

      <CampaignFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        stages={stages}
        agents={agents}
        onSubmit={async (values: CampaignInput) => {
          const created = await channelCampaignApi.create(getAccessToken, values);
          router.push(`/campaigns/channels/${created.id}`);
        }}
      />
    </PageLayout>
  );
}

export default function ChannelCampaignsPage() {
  return <Suspense fallback={null}><ChannelCampaigns /></Suspense>;
}
