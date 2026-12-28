"use client";

import { Check, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { type CampaignInput, type ChannelCampaign, type ChannelId, CHANNELS, LINKEDIN_POST_LIMIT,OBJECTIVES } from "./api";
import { ChannelMark } from "./ChannelMark";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export const EMPTY_CAMPAIGN: CampaignInput = {
  name: "",
  objective: "lead_generation",
  channels: ["bulk_email"],
  audience: "all_leads",
  audience_stage: null,
  message: "",
  email_subject: "",
  image_url: null,
  start_date: null,
  window_start: "10:00",
  window_end: "19:00",
  timezone: "Asia/Kolkata",
  daily_limit: 100,
  workflow_id: null,
};

export function CampaignFormDialog({ open, onOpenChange, campaign, stages, agents, onSubmit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign?: ChannelCampaign | null;
  stages: string[];
  agents: Array<{ id: number; name: string }>;
  onSubmit: (values: CampaignInput) => Promise<void>;
}) {
  const [form, setForm] = useState<CampaignInput>(EMPTY_CAMPAIGN);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm(campaign ? {
      name: campaign.name,
      objective: campaign.objective,
      channels: campaign.channels,
      audience: campaign.audience,
      audience_stage: campaign.audience_stage,
      message: campaign.message,
      email_subject: campaign.email_subject,
      image_url: campaign.image_url,
      start_date: campaign.start_date,
      window_start: campaign.window_start,
      window_end: campaign.window_end,
      timezone: campaign.timezone,
      daily_limit: campaign.daily_limit,
      workflow_id: campaign.workflow_id,
    } : { ...EMPTY_CAMPAIGN, workflow_id: agents[0]?.id ?? null });
  }, [open, campaign, agents]);

  const set = <K extends keyof CampaignInput>(key: K, value: CampaignInput[K]) => setForm((current) => ({ ...current, [key]: value }));
  const toggleChannel = (id: ChannelId) =>
    set("channels", form.channels.includes(id) ? form.channels.filter((item) => item !== id) : [...form.channels, id]);
  const has = (id: ChannelId) => form.channels.includes(id);
  const messageChannels = form.channels.some((id) => id !== "voice_call");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.channels.length) return setError("Choose at least one channel.");
    if (has("linkedin") && form.message.length > LINKEDIN_POST_LIMIT) return setError(`LinkedIn posts are limited to ${LINKEDIN_POST_LIMIT} characters.`);
    if (form.audience === "crm_stage" && !form.audience_stage) return setError("Choose a funnel stage.");
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ ...form, workflow_id: has("voice_call") ? form.workflow_id : null });
      onOpenChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this campaign.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{campaign ? "Edit campaign" : "New campaign"}</DialogTitle>
          <DialogDescription>Reach your CRM leads on several channels at once. It stays a draft until you launch it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="cc-name">Campaign name</Label><Input id="cc-name" required maxLength={160} value={form.name} onChange={(event) => set("name", event.target.value)} placeholder="December offer" /></div>
            <div className="space-y-2"><Label htmlFor="cc-goal">Goal</Label><select id="cc-goal" className={selectClass} value={form.objective} onChange={(event) => set("objective", event.target.value)}>{OBJECTIVES.map((objective) => <option key={objective.id} value={objective.id}>{objective.title}</option>)}</select></div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Channels</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHANNELS.map((channel) => {
                const active = has(channel.id);
                return (
                  <button key={channel.id} type="button" aria-pressed={active} onClick={() => toggleChannel(channel.id)} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition", active ? "border-primary bg-accent ring-1 ring-primary/30" : "border-border hover:border-primary/50")}>
                    <ChannelMark id={channel.id} className="h-5 w-5" />
                    <span className="min-w-0 flex-1 truncate font-medium">{channel.short}</span>
                    {active && <Check className="h-4 w-4 shrink-0 text-primary" />}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="cc-audience">Audience</Label><select id="cc-audience" className={selectClass} value={form.audience} onChange={(event) => set("audience", event.target.value as CampaignInput["audience"])}><option value="all_leads">All CRM leads</option><option value="crm_stage">Leads in a funnel stage</option></select></div>
            {form.audience === "crm_stage" && <div className="space-y-2"><Label htmlFor="cc-stage">Funnel stage</Label><select id="cc-stage" className={selectClass} value={form.audience_stage ?? ""} onChange={(event) => set("audience_stage", event.target.value || null)}><option value="">Choose a stage</option>{stages.map((stage) => <option key={stage} value={stage}>{stage}</option>)}</select></div>}
            {has("voice_call") && <div className="space-y-2"><Label htmlFor="cc-agent">Voice agent</Label><select id="cc-agent" className={selectClass} value={form.workflow_id ?? ""} onChange={(event) => set("workflow_id", event.target.value ? Number(event.target.value) : null)}><option value="">Choose an agent</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></div>}
          </div>

          {messageChannels && (
            <div className="space-y-4">
              {has("bulk_email") && <div className="space-y-2"><Label htmlFor="cc-subject">Email subject</Label><Input id="cc-subject" maxLength={200} value={form.email_subject} onChange={(event) => set("email_subject", event.target.value)} placeholder="A quick question, {first_name}" /></div>}
              <div className="space-y-2">
                <Label htmlFor="cc-message">Message</Label>
                <Textarea id="cc-message" rows={5} maxLength={4000} value={form.message} onChange={(event) => set("message", event.target.value)} placeholder={"Hi {first_name}, …"} />
                <p className={cn("text-xs", has("linkedin") && form.message.length > LINKEDIN_POST_LIMIT ? "font-medium text-destructive" : "text-muted-foreground")}>
                  Use {"{name}"}, {"{first_name}"} or {"{company}"} to personalize email, SMS and WhatsApp. Social posts publish once, without personal details.
                  {has("linkedin") && ` · ${form.message.length}/${LINKEDIN_POST_LIMIT} for LinkedIn`}
                </p>
              </div>
              {(has("instagram") || has("facebook")) && <div className="space-y-2"><Label htmlFor="cc-image">Image URL{has("instagram") ? "" : " (optional)"}</Label><Input id="cc-image" type="url" maxLength={1000} value={form.image_url ?? ""} onChange={(event) => set("image_url", event.target.value || null)} placeholder="https://…/offer.jpg" /><p className="text-xs text-muted-foreground">A public image link. Instagram requires one; Facebook posts it with your message.</p></div>}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-4">
            <div className="space-y-2"><Label htmlFor="cc-start">Start date</Label><Input id="cc-start" type="date" value={form.start_date ?? ""} onChange={(event) => set("start_date", event.target.value || null)} /></div>
            <div className="space-y-2"><Label htmlFor="cc-from">Send from</Label><Input id="cc-from" type="time" value={form.window_start} onChange={(event) => set("window_start", event.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="cc-until">Send until</Label><Input id="cc-until" type="time" value={form.window_end} onChange={(event) => set("window_end", event.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="cc-limit">Daily limit</Label><Input id="cc-limit" type="number" min={1} max={10000} value={form.daily_limit} onChange={(event) => set("daily_limit", Math.max(1, Number(event.target.value) || 1))} /></div>
          </div>
          <div className="space-y-2"><Label htmlFor="cc-tz">Time zone</Label><Input id="cc-tz" maxLength={64} value={form.timezone} onChange={(event) => set("timezone", event.target.value)} placeholder="Asia/Kolkata" /></div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{campaign ? "Save changes" : "Create draft"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
