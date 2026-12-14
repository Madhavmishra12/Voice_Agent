import { client } from "@/client/client.gen";
import { detailFromError } from "@/lib/apiError";

export type ChannelId = "voice_call" | "whatsapp" | "bulk_email" | "bulk_sms" | "facebook" | "instagram" | "x";

export const CHANNELS: Array<{ id: ChannelId; title: string; short: string; social?: boolean }> = [
  { id: "voice_call", title: "AI voice calls", short: "Voice" },
  { id: "whatsapp", title: "WhatsApp", short: "WhatsApp" },
  { id: "bulk_email", title: "Email", short: "Email" },
  { id: "bulk_sms", title: "SMS", short: "SMS" },
  { id: "facebook", title: "Facebook", short: "Facebook", social: true },
  { id: "instagram", title: "Instagram", short: "Instagram", social: true },
  { id: "x", title: "X (Twitter)", short: "X", social: true },
];
export const channelTitle = (id: string) => CHANNELS.find((channel) => channel.id === id)?.title ?? id;

export const OBJECTIVES = [
  { id: "lead_generation", title: "Generate new leads" },
  { id: "follow_up", title: "Follow up on leads" },
  { id: "appointments", title: "Book appointments" },
  { id: "promotion", title: "Promote an offer" },
  { id: "re_engagement", title: "Win back customers" },
] as const;
export const objectiveTitle = (id: string) => OBJECTIVES.find((objective) => objective.id === id)?.title ?? id;

export const X_POST_LIMIT = 280;

export type ChannelField = { key: string; label: string; secret: boolean; required: boolean; placeholder: string; help: string };
export type ChannelConnection = {
  id: Exclude<ChannelId, "voice_call">;
  title: string;
  provider: string;
  fields: ChannelField[];
  connected: boolean;
  display_name: string;
  config: Record<string, string>;
  missing: string[];
};

export type CampaignStatus = "draft" | "running" | "paused" | "completed" | "failed";
export type ChannelCampaign = {
  id: number;
  name: string;
  objective: string;
  channels: ChannelId[];
  audience: "all_leads" | "crm_stage";
  audience_stage: string | null;
  message: string;
  email_subject: string;
  image_url: string | null;
  start_date: string | null;
  window_start: string;
  window_end: string;
  timezone: string;
  daily_limit: number;
  workflow_id: number | null;
  status: CampaignStatus;
  source: string;
  last_error: string | null;
  launched_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  stats: Record<string, Record<string, number>>;
};

export type CampaignInput = Pick<ChannelCampaign,
  "name" | "objective" | "channels" | "audience" | "audience_stage" | "message" | "email_subject" | "image_url" |
  "start_date" | "window_start" | "window_end" | "timezone" | "daily_limit" | "workflow_id"> & {
  source?: "manual" | "onboarding";
  contact_file?: { file_key: string; file_name?: string; source_type?: string } | null;
};

export type Delivery = {
  id: number;
  channel: ChannelId;
  contact_id: number | null;
  contact_name: string | null;
  recipient: string | null;
  status: "pending" | "sent" | "failed" | "skipped";
  provider_message_id: string | null;
  error: string | null;
  sent_at: string | null;
};

type TokenGetter = () => Promise<string>;

async function call<T>(getToken: TokenGetter, method: "get" | "post" | "put" | "patch" | "delete", url: string, fallback: string, body?: unknown): Promise<T> {
  const token = await getToken();
  const response = await client[method]<{ 200: T; 201: T; 204: T }>({
    url,
    headers: { Authorization: `Bearer ${token}` },
    ...(body !== undefined ? { body } : {}),
  });
  if (response.error) throw new Error(detailFromError(response.error, fallback));
  return response.data as T;
}

const BASE = "/api/v1/channel-campaigns";

export const channelCampaignApi = {
  listChannels: (getToken: TokenGetter) => call<ChannelConnection[]>(getToken, "get", `${BASE}/channels`, "Could not load channel connections."),
  saveChannel: (getToken: TokenGetter, channel: string, body: { display_name: string; config: Record<string, string> }) =>
    call<ChannelConnection>(getToken, "put", `${BASE}/channels/${channel}`, "Could not save this connection.", body),
  disconnectChannel: (getToken: TokenGetter, channel: string) => call<void>(getToken, "delete", `${BASE}/channels/${channel}`, "Could not disconnect this channel."),
  list: (getToken: TokenGetter) => call<ChannelCampaign[]>(getToken, "get", BASE, "Could not load campaigns."),
  get: (getToken: TokenGetter, id: number) => call<ChannelCampaign>(getToken, "get", `${BASE}/${id}`, "Could not load this campaign."),
  create: (getToken: TokenGetter, body: CampaignInput) => call<ChannelCampaign>(getToken, "post", BASE, "Could not create this campaign.", body),
  update: (getToken: TokenGetter, id: number, body: Partial<CampaignInput>) => call<ChannelCampaign>(getToken, "patch", `${BASE}/${id}`, "Could not save this campaign.", body),
  remove: (getToken: TokenGetter, id: number) => call<void>(getToken, "delete", `${BASE}/${id}`, "Could not delete this campaign."),
  launch: (getToken: TokenGetter, id: number) => call<ChannelCampaign>(getToken, "post", `${BASE}/${id}/launch`, "Could not launch this campaign."),
  pause: (getToken: TokenGetter, id: number) => call<ChannelCampaign>(getToken, "post", `${BASE}/${id}/pause`, "Could not pause this campaign."),
  deliveries: (getToken: TokenGetter, id: number) => call<Delivery[]>(getToken, "get", `${BASE}/${id}/deliveries`, "Could not load sends."),
  voiceSource: (getToken: TokenGetter, id: number) =>
    call<{ workflow_id: number | null; campaign_name: string; contact_file: { file_key: string; file_name: string; source_type: string } }>(
      getToken, "post", `${BASE}/${id}/voice-source`, "Could not prepare the call list."),
};

/** Totals across channels from a campaign's stats. */
export function totals(stats: ChannelCampaign["stats"]) {
  const sum = { pending: 0, sent: 0, failed: 0, skipped: 0 };
  for (const byStatus of Object.values(stats)) {
    for (const [status, count] of Object.entries(byStatus)) {
      if (status in sum) sum[status as keyof typeof sum] += count;
    }
  }
  return sum;
}

export const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
  running: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  paused: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  completed: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  failed: "bg-red-500/15 text-red-600 dark:text-red-400",
};
