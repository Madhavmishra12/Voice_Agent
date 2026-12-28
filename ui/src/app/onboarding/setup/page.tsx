"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Banknote,
  Building2,
  Car,
  Check,
  ChevronRight,
  CircleHelp,
  Factory,
  GraduationCap,
  Headphones,
  HeartPulse,
  Laptop,
  Loader2,
  LogOut,
  Phone,
  Plane,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { client } from "@/client/client.gen";
import { formDataBodySerializer } from "@/client/core/bodySerializer.gen";
import {
  createWorkflowApiV1WorkflowCreateDefinitionPost,
  finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost,
  getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet,
  getPresignedUploadUrlApiV1S3PresignedUploadUrlPost,
  saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut,
  savePreferencesApiV1OrganizationsPreferencesPut,
} from "@/client/sdk.gen";
import type { OrganizationSetupOnboardingState } from "@/client/types.gen";
import { BrandLogo } from "@/components/BrandLogo";
import { channelCampaignApi, type ChannelId } from "@/components/channel-campaigns/api";
import { ChannelMark } from "@/components/channel-campaigns/ChannelMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { detailFromError } from "@/lib/apiError";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type StepAnswers = Record<string, Record<string, unknown>>;

/** An earlier build had a separate Campaign step stored as "10"; it now lives in Channels ("5"). */
const LEGACY_CAMPAIGN_STEP = 10;
const AGENT_SCRIPT_MAX_CHARS = 20000;
const SCRIPT_EXTENSIONS = ["pdf", "docx", "txt", "md", "text"];
const SCRIPT_MAX_BYTES = 5 * 1024 * 1024;

// `key` is the step's stored answer key, kept stable so saved progress keeps working.
const STEPS = [
  { key: 1, title: "Your business", description: "Name, website, country and time zone" },
  { key: 2, title: "Your industry", description: "What you do, in a couple of taps" },
  { key: 3, title: "AI questions", description: "A few questions about your business" },
  { key: 4, title: "Funnel", description: "The stages your leads move through" },
  { key: 5, title: "Channels & campaign", description: "Calls, WhatsApp, email, SMS and socials" },
  { key: 6, title: "Your AI caller", description: "What it says and does on a call" },
  { key: 7, title: "Upload leads & script", description: "Your contacts and your agent's call script" },
  { key: 8, title: "Terms and Conditions", description: "Review and accept the terms" },
  { key: 9, title: "Go live", description: "Create and review your first agent" },
];
const STEP_ORDER = STEPS.map((item) => item.key);
const LAST_STEP = STEP_ORDER[STEP_ORDER.length - 1];
const stepPosition = (key: number) => STEP_ORDER.indexOf(key) + 1;
const nextStepKey = (key: number) => STEP_ORDER[STEP_ORDER.indexOf(key) + 1];
const previousStepKey = (key: number) => STEP_ORDER[STEP_ORDER.indexOf(key) - 1];

const INDUSTRIES = [
  { title: "Real Estate", description: "Property sales, rentals and investments", icon: Building2 },
  { title: "Healthcare", description: "Clinics, hospitals and medical services", icon: HeartPulse },
  { title: "Education", description: "Schools, coaching and online learning", icon: GraduationCap },
  { title: "Financial Services", description: "Loans, insurance and investments", icon: Banknote },
  { title: "E-Commerce / Retail", description: "Online and offline product sales", icon: ShoppingBag },
  { title: "Manufacturing", description: "Production and industrial operations", icon: Factory },
  { title: "Logistics", description: "Shipping, delivery and supply chain", icon: Truck },
  { title: "Travel & Hospitality", description: "Hotels, tours and travel services", icon: Plane },
  { title: "Insurance", description: "Life, health and general insurance", icon: ShieldCheck },
  { title: "SaaS / Technology", description: "Software products and technology services", icon: Laptop },
  { title: "Automotive", description: "Car sales, service and auto parts", icon: Car },
  { title: "Other", description: "Another industry or business type", icon: Building2 },
];

type ContactChannel = { id: string; title: string; description: string; social?: { field: string; label: string; placeholder: string } };
const CONTACT_CHANNELS: ContactChannel[] = [
  { id: "voice_call", title: "Voice call agent", description: "Talk to leads with an AI phone agent" },
  { id: "whatsapp", title: "WhatsApp agent", description: "Follow up with customers on WhatsApp" },
  { id: "bulk_email", title: "Bulk email", description: "Send email campaigns to selected leads" },
  { id: "bulk_sms", title: "Bulk SMS", description: "Send text-message campaigns to selected leads" },
  { id: "facebook", title: "Facebook", description: "Page posts, ads and Messenger leads", social: { field: "facebook_page", label: "Facebook Page URL", placeholder: "facebook.com/yourbusiness" } },
  { id: "instagram", title: "Instagram", description: "Posts, reels, ads and DM leads", social: { field: "instagram_handle", label: "Instagram handle", placeholder: "@yourbusiness" } },
  { id: "linkedin", title: "LinkedIn", description: "Company page posts and B2B leads", social: { field: "linkedin_url", label: "LinkedIn page", placeholder: "linkedin.com/company/yourbusiness" } },
];

const CAMPAIGN_OBJECTIVES = [
  { id: "lead_generation", title: "Generate new leads", description: "Reach new people and capture enquiries" },
  { id: "follow_up", title: "Follow up on leads", description: "Re-contact people who already enquired" },
  { id: "appointments", title: "Book appointments", description: "Get leads to schedule a call or visit" },
  { id: "promotion", title: "Promote an offer", description: "Announce a product, launch or discount" },
  { id: "re_engagement", title: "Win back customers", description: "Reconnect with past or inactive customers" },
];

const SOCIAL_CHANNEL_IDS = CONTACT_CHANNELS.filter((channel) => channel.social).map((channel) => channel.id);
const CAMPAIGN_AUDIENCES = [
  { id: "uploaded_leads", title: "Leads I uploaded" },
  { id: "crm_stage", title: "Leads in a CRM funnel stage" },
  { id: "social_followers", title: "New leads from my social pages" },
  { id: "all_leads", title: "All leads in my CRM" },
];
const LINKEDIN_POST_LIMIT = 3000;

const INDUSTRY_TYPES: Record<string, Array<{ title: string; description: string }>> = {
  "Real Estate": [
    { title: "Residential sales", description: "Homes, apartments and plots" },
    { title: "Rentals & property management", description: "Leasing and tenant enquiries" },
    { title: "Commercial property", description: "Offices, retail and industrial spaces" },
    { title: "Property investment", description: "Investment and development enquiries" },
  ],
  Healthcare: [
    { title: "Clinics & practices", description: "Appointments and patient enquiries" },
    { title: "Hospitals & diagnostics", description: "Care, testing and service enquiries" },
    { title: "Wellness services", description: "Wellness, therapy and fitness services" },
    { title: "Other healthcare", description: "Another health service" },
  ],
  Education: [
    { title: "Schools & colleges", description: "Admissions and student support" },
    { title: "Coaching & test preparation", description: "Courses, batches and enrolment" },
    { title: "Online learning", description: "Digital courses and learning platforms" },
    { title: "Other education", description: "Another education service" },
  ],
  "Financial Services": [
    { title: "Loans & credit", description: "Loan enquiries and eligibility" },
    { title: "Insurance & investments", description: "Policies and investment services" },
    { title: "Banking & payments", description: "Accounts, payments and financial tools" },
    { title: "Other financial services", description: "Another financial service" },
  ],
  "E-Commerce / Retail": [
    { title: "Online store", description: "Products sold through a website or app" },
    { title: "Retail locations", description: "In-store products and services" },
    { title: "Subscriptions & memberships", description: "Recurring products or services" },
    { title: "Other retail", description: "Another retail business" },
  ],
  Manufacturing: [
    { title: "Industrial production", description: "Manufactured goods and components" },
    { title: "Wholesale & distribution", description: "Bulk orders and distribution" },
    { title: "Custom manufacturing", description: "Made-to-order products" },
    { title: "Other manufacturing", description: "Another production business" },
  ],
  Logistics: [
    { title: "Shipping & freight", description: "Domestic or international transport" },
    { title: "Delivery services", description: "Last-mile and local delivery" },
    { title: "Warehousing & supply chain", description: "Storage and supply operations" },
    { title: "Other logistics", description: "Another logistics service" },
  ],
  "Travel & Hospitality": [
    { title: "Hotels & stays", description: "Bookings and guest enquiries" },
    { title: "Tours & travel", description: "Trips, tours and travel planning" },
    { title: "Restaurants & events", description: "Dining, events and reservations" },
    { title: "Other hospitality", description: "Another travel or hospitality service" },
  ],
  Insurance: [
    { title: "Life & health insurance", description: "Personal coverage and renewals" },
    { title: "General insurance", description: "Property, vehicle and business cover" },
    { title: "Insurance brokerage", description: "Comparing policies and providers" },
    { title: "Other insurance", description: "Another insurance service" },
  ],
  "SaaS / Technology": [
    { title: "B2B SaaS", description: "Software products for businesses" },
    { title: "Mobile Apps", description: "iOS and Android applications" },
    { title: "IT Services", description: "Outsourcing and consulting" },
    { title: "Cybersecurity", description: "Security products and services" },
    { title: "AI / Data", description: "AI, machine learning and analytics" },
    { title: "Other technology", description: "Another software or technology business" },
  ],
  Automotive: [
    { title: "Vehicle sales", description: "New or used vehicle enquiries" },
    { title: "Service & repairs", description: "Maintenance and workshop bookings" },
    { title: "Parts & accessories", description: "Vehicle parts and accessories" },
    { title: "Other automotive", description: "Another automotive business" },
  ],
  Other: [
    { title: "Business services", description: "Professional and local services" },
    { title: "Non-profit", description: "Fundraising and community services" },
    { title: "Other", description: "Something that does not fit these options" },
  ],
};

const USE_CASES = [
  { value: "recruiting", title: "Hiring & recruiting", description: "Screen applicants and coordinate interviews", icon: Users },
  { value: "sales", title: "Sales follow-up", description: "Qualify enquiries and follow up with leads", icon: Phone },
  { value: "support", title: "Customer support", description: "Answer questions and route requests", icon: Headphones },
  { value: "education", title: "Education", description: "Support students, families and admissions", icon: GraduationCap },
  { value: "healthcare", title: "Healthcare", description: "Help with approved patient or clinic calls", icon: HeartPulse },
  { value: "other", title: "Something else", description: "Set up a workflow for another use case", icon: Building2 },
];

const GOALS = [
  "Follow up with a new enquiry",
  "Screen a candidate",
  "Answer common questions",
  "Book or confirm an appointment",
  "Collect feedback or survey responses",
  "Send a reminder or callback",
];
const DEFAULT_AI_QUESTIONS = [
  "What are you looking for help with?",
  "What details should we know to help you?",
  "What would you like to happen next?",
];
type CallFlowConfig = {
  pitch: string;
  interest_check: string;
  interested: string;
  not_interested: string;
  next_step: string;
  interested_steps: string[];
  not_interested_steps: string[];
};
const DEFAULT_CALL_FLOW: CallFlowConfig = {
  pitch: "Briefly explain how the business can help, using only the information provided above.",
  interest_check: "Does the caller want to continue?",
  interested: "Ask what they need and recommend the most relevant next step.",
  not_interested: "Thank them politely, respect their decision, and end the call.",
  next_step: "Confirm the agreed next step and update the lead details. Never claim a booking or transfer is complete unless the connected integration confirms it.",
  interested_steps: [],
  not_interested_steps: [],
};
const LANGUAGES = ["English", "Hindi", "Gujarati", "Bengali", "Tamil", "Telugu", "Marathi", "Kannada"];
const DEFAULT_FLOW = "New\nContacted\nInterested\nMeeting booked\nWon\nLost";
const DEFAULT_STAGE_COLORS = ["#3b82f6", "#8b5cf6", "#f59e0b", "#f97316", "#06b6d4", "#ec4899", "#6366f1", "#10b981", "#ef4444"];
const LEAD_DETAILS = ["Name", "Phone number", "What they need", "Location", "Budget", "Best time to call"];
const DEFAULT_AGENT_INSTRUCTIONS =
  "Be warm, clear and concise. Ask one question at a time, listen carefully, and follow the workflow configured for this agent. Never claim an action is complete unless it has been confirmed.";

const TERMS_URL = "https://fcoused.com/terms-of-service";
const CONTACT_FILE_LIMIT_BYTES = 10 * 1024 * 1024;

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asStringList(value: unknown, fallback: string[] = []) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : fallback;
}

function asCallFlow(value: unknown): CallFlowConfig {
  const saved = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  return {
    pitch: asString(saved.pitch, DEFAULT_CALL_FLOW.pitch),
    interest_check: asString(saved.interest_check, DEFAULT_CALL_FLOW.interest_check),
    interested: asString(saved.interested, DEFAULT_CALL_FLOW.interested),
    not_interested: asString(saved.not_interested, DEFAULT_CALL_FLOW.not_interested),
    next_step: asString(saved.next_step, DEFAULT_CALL_FLOW.next_step),
    interested_steps: asStringList(saved.interested_steps),
    not_interested_steps: asStringList(saved.not_interested_steps),
  };
}

export default function ProductSetupOnboardingPage() {
  const router = useRouter();
  const { user, loading: authLoading, getAccessToken, logout, provider } = useAuth();
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [step, setStep] = useState(1);
  const [completedSteps, setCompletedSteps] = useState<number[]>([]);
  const [answers, setAnswers] = useState<StepAnswers>({});
  const [uploadingLeads, setUploadingLeads] = useState(false);
  const [createdWorkflowId, setCreatedWorkflowId] = useState<number | null>(null);
  const fetched = useRef(false);
  const scriptInputRef = useRef<HTMLInputElement>(null);
  const [readingScript, setReadingScript] = useState(false);

  const handleAuthFailure = useCallback(async (err: unknown) => {
    const message = err instanceof Error ? err.message : detailFromError(err, "");
    if (!/invalid or expired token|invalid authorization token|authorization header required|user not found|unauthorized/i.test(message)) {
      return false;
    }

    if (provider !== "local") {
      await logout();
      return true;
    }

    // OSS auth stores a JWT in an httpOnly cookie. Clear a rejected token and
    // return to this setup page after the user signs in again.
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // The redirect should still recover the user if the cookie endpoint is
      // temporarily unavailable; the next successful sign-in replaces it.
    } finally {
      const next = `${window.location.pathname}${window.location.search}`;
      router.replace(`/auth/login?reason=session-expired&next=${encodeURIComponent(next)}`);
    }
    return true;
  }, [logout, provider, router]);

  useEffect(() => {
    if (authLoading || fetched.current) return;
    if (!user) {
      const next = encodeURIComponent("/onboarding/setup");
      router.replace(providerRef.current === "local" ? `/auth/login?next=${next}` : "/handler/sign-in");
      return;
    }
    fetched.current = true;
    void (async () => {
      try {
        const token = await getAccessToken();
        const response = await getOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingGet({
          headers: { Authorization: `Bearer ${token}` },
        });
        if (response.error) {
          const requestError = new Error(detailFromError(response.error, "Could not load setup progress."));
          if (await handleAuthFailure(requestError)) return;
          throw requestError;
        }
        const data = response.data as OrganizationSetupOnboardingState;
        const savedStep = data.current_step === LEGACY_CAMPAIGN_STEP ? 5 : data.current_step ?? 1;
        setStep(STEP_ORDER.includes(savedStep) ? savedStep : 1);
        setCompletedSteps(data.completed_steps ?? []);
        const loaded = (data.answers ?? {}) as StepAnswers;
        const legacyCampaign = loaded[String(LEGACY_CAMPAIGN_STEP)];
        if (legacyCampaign && legacyCampaign.skipped !== true) {
          // Fold the old Campaign step's answers into Channels without overwriting newer ones.
          const { campaign_channels: legacyChannels, ...legacyRest } = legacyCampaign;
          loaded["5"] = {
            ...legacyRest,
            ...(loaded["5"] ?? {}),
            selected_channels: Array.from(new Set([...asStringList(loaded["5"]?.selected_channels, ["voice_call"]), ...asStringList(legacyChannels)])),
          };
        }
        setAnswers(loaded);
        const priorWorkflowId = Number(data.answers?.["9"]?.workflow_id);
        if (Number.isInteger(priorWorkflowId) && priorWorkflowId > 0) setCreatedWorkflowId(priorWorkflowId);
      } catch (err) {
        if (await handleAuthFailure(err)) return;
        setError(err instanceof Error ? err.message : "Could not load setup progress.");
      } finally {
        setLoading(false);
      }
    })();
  }, [authLoading, getAccessToken, handleAuthFailure, router, user]);

  const current = useMemo(() => answers[String(step)] ?? {}, [answers, step]);
  const position = stepPosition(step);
  const progress = Math.round((position / STEPS.length) * 100);
  const industry = asString(answers["2"]?.industry);
  const businessName = asString(answers["1"]?.business_name, "Your workspace");
  const selectedGoals = asStringList(answers["3"]?.goals);
  const selectedBusinessTypes = asStringList(answers["2"]?.business_types);
  const discoveryQuestions = asStringList(current.questions, DEFAULT_AI_QUESTIONS);
  const funnelStages = asString(current.stages, DEFAULT_FLOW).split(/\r?\n/).map((stage) => stage.trim());
  const savedStageColors = asStringList(current.stage_colors);
  const stageColors = funnelStages.map((_, index) => savedStageColors[index] ?? DEFAULT_STAGE_COLORS[index % DEFAULT_STAGE_COLORS.length]);
  const selectedLeadDetails = asStringList(answers["4"]?.lead_details, ["Name", "Phone number", "What they need"]);
  const crmMode = asString(answers["4"]?.crm_mode, "fcoused_builtin");
  const selectedLanguages = asStringList(answers["6"]?.languages, ["English", "Hindi"]);
  const selectedChannels = asStringList(current.selected_channels, current.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"]);
  const selectedUseCase = asString(answers["3"]?.use_case);
  const agentCallFlow = asCallFlow(answers["6"]?.call_flow);
  const callFlow = asCallFlow(current.call_flow);
  const campaign = answers["5"] ?? {};
  const campaignPlanned = !!asString(campaign.campaign_name).trim();
  const campaignMessage = asString(current.message);
  const campaignStages = asString(answers["4"]?.stages, DEFAULT_FLOW).split(/\r?\n/).map((stage) => stage.trim()).filter(Boolean);

  const updateAnswer = (key: string, value: unknown) => {
    setAnswers((previous) => ({
      ...previous,
      [String(step)]: { ...(previous[String(step)] ?? {}), [key]: value },
    }));
    setSaved(false);
  };

  const persistStep = async (nextStep: number, completedStep?: number) => {
    setSaving(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (step === 1) {
        const preferencesResponse = await savePreferencesApiV1OrganizationsPreferencesPut({
          headers: { Authorization: `Bearer ${token}` },
          body: { timezone: asString(answers["1"]?.timezone, "Asia/Kolkata") },
        });
        if (preferencesResponse.error) {
          throw new Error(detailFromError(preferencesResponse.error, "The organization time zone could not be applied."));
        }
      }
      const stepAnswers: Record<string, unknown> = { ...(answers[String(step)] ?? {}) };
      if (step === 1 && !asString(stepAnswers.timezone)) stepAnswers.timezone = "Asia/Kolkata";
      if (step === 3) {
        const questions = asStringList(stepAnswers.questions, DEFAULT_AI_QUESTIONS)
          .map((question) => question.trim())
          .filter(Boolean)
          .slice(0, 7);
        stepAnswers.questions = questions.length ? questions : DEFAULT_AI_QUESTIONS;
      }
      if (step === 4) {
        const stages = asString(stepAnswers.stages, DEFAULT_FLOW).split(/\r?\n/).map((stage) => stage.trim()).filter(Boolean);
        stepAnswers.stages = stages.join("\n");
        const colors = asStringList(stepAnswers.stage_colors);
        stepAnswers.stage_colors = stages.map((_, index) => colors[index] ?? DEFAULT_STAGE_COLORS[index % DEFAULT_STAGE_COLORS.length]);
        if (!asString(stepAnswers.crm_mode)) stepAnswers.crm_mode = "fcoused_builtin";
        if (!["fcoused_builtin", "connect_later"].includes(asString(stepAnswers.crm_mode))) {
          stepAnswers.crm_mode = "fcoused_builtin";
        }
      }
      if (step === 5) {
        stepAnswers.selected_channels = asStringList(stepAnswers.selected_channels, stepAnswers.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"])
          .filter((channel) => CONTACT_CHANNELS.some((option) => option.id === channel));
        if (!asString(stepAnswers.campaign_name).trim()) stepAnswers.campaign_name = `${asString(answers["1"]?.business_name, "My")} launch campaign`;
        if (!asString(stepAnswers.objective)) stepAnswers.objective = "lead_generation";
        if (!asString(stepAnswers.audience)) stepAnswers.audience = "uploaded_leads";
        stepAnswers.launch_mode = "draft";
        for (const channel of CONTACT_CHANNELS) {
          if (!channel.social) continue;
          if ((stepAnswers.selected_channels as string[]).includes(channel.id)) stepAnswers[channel.social.field] = asString(stepAnswers[channel.social.field]).trim();
          else delete stepAnswers[channel.social.field];
        }
      }
      if (step === 7) {
        const script = asString(stepAnswers.agent_script).trim().slice(0, AGENT_SCRIPT_MAX_CHARS);
        if (script) stepAnswers.agent_script = script;
        else { delete stepAnswers.agent_script; delete stepAnswers.agent_script_name; }
      }
      if (step === 6) {
        if (!asString(stepAnswers.agent_name)) stepAnswers.agent_name = "Fcoused Voice Agent";
        if (!Array.isArray(stepAnswers.languages)) stepAnswers.languages = ["English", "Hindi"];
        if (!asString(stepAnswers.voice_style)) stepAnswers.voice_style = "feminine";
        if (!asString(stepAnswers.opening_line)) stepAnswers.opening_line = "Hi, I’m the Fcoused voice agent. How can I help you today?";
        if (!asString(stepAnswers.instructions)) stepAnswers.instructions = DEFAULT_AGENT_INSTRUCTIONS;
        const flow = asCallFlow(stepAnswers.call_flow);
        stepAnswers.call_flow = {
          ...flow,
          interested_steps: flow.interested_steps.map((item) => item.trim()).filter(Boolean),
          not_interested_steps: flow.not_interested_steps.map((item) => item.trim()).filter(Boolean),
        };
      }
      if (step === 8) {
        if (stepAnswers.accepted_terms === true) {
          stepAnswers.terms_url = TERMS_URL;
          stepAnswers.accepted_at = asString(stepAnswers.accepted_at, new Date().toISOString());
        } else {
          delete stepAnswers.terms_url;
          delete stepAnswers.accepted_at;
        }
      }
      const response = await saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut({
        headers: { Authorization: `Bearer ${token}` },
        body: {
          step,
          current_step: nextStep,
          completed_step: completedStep,
          answers: stepAnswers,
        },
      });
      if (response.error) throw new Error(detailFromError(response.error, "Could not save your setup."));
      if (response.data) setCompletedSteps(response.data.completed_steps ?? completedSteps);
      setAnswers((previous) => ({ ...previous, [String(step)]: stepAnswers }));
      setStep(nextStep);
      setSaved(true);
      return true;
    } catch (err) {
      if (await handleAuthFailure(err)) return false;
      setError(err instanceof Error ? err.message : "Could not save your setup.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const validationMessage = useMemo(() => {
    if (step === 1 && !asString(current.business_name).trim()) return "Enter a workspace name to continue.";
    if (step === 2 && !asString(current.industry)) return "Choose the industry that best fits your business.";
    if (step === 2 && !asStringList(current.business_types).length) return "Choose at least one business type.";
    if (step === 3 && !asString(current.use_case)) return "Choose what you want the AI caller to do.";
    if (step === 3 && !asStringList(current.questions, DEFAULT_AI_QUESTIONS).some((question) => question.trim())) return "Keep at least one AI question, or add a question before continuing.";
    if (step === 4 && !asString(current.stages, DEFAULT_FLOW).split(/\r?\n/).some((stage) => stage.trim())) return "Add at least one funnel stage.";
    if (step === 5 && !asStringList(current.selected_channels, current.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"]).length) return "Choose at least one contact channel.";
    if (step === 6 && !asString(current.agent_name, "Fcoused Voice Agent").trim()) return "Give your agent a name.";
    if (step === 5 && asStringList(current.selected_channels, ["voice_call"]).includes("linkedin") && asString(current.message).length > LINKEDIN_POST_LIMIT) return `Shorten the campaign message to ${LINKEDIN_POST_LIMIT} characters for LinkedIn, or remove LinkedIn.`;
    if (step === 8 && current.accepted_terms !== true) return "Please review and accept the terms to continue.";
    return null;
  }, [current, step]);

  const continueStep = async () => {
    if (validationMessage) {
      setError(validationMessage);
      return;
    }
    const next = nextStepKey(step);
    if (next !== undefined) await persistStep(next, step);
  };

  const goBack = async () => {
    const previous = previousStepKey(step);
    if (previous !== undefined) await persistStep(previous);
  };

  const saveAndExit = async () => {
    if (!(await persistStep(step))) return;
    // Progress stays saved; this lets the member reach the dashboard for the
    // rest of this browser session without being sent back into setup.
    sessionStorage.setItem("fcoused-setup-save-exit", "1");
    router.push("/overview");
  };

  const uploadLeadFile = async (file: File) => {
    const extension = file.name.split(".").pop()?.toLowerCase();
    const sourceType = extension === "xlsx" ? "xlsx" : extension === "csv" ? "csv" : null;
    if (!sourceType) {
      setError("Choose a CSV or Excel (.xlsx) contact list.");
      return;
    }
    if (file.size > CONTACT_FILE_LIMIT_BYTES) {
      setError("The contact list must be 10 MB or smaller.");
      return;
    }

    setUploadingLeads(true);
    setError(null);
    try {
      const token = await getAccessToken();
      const contentType = sourceType === "xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv";
      const { data, error: presignError } = await getPresignedUploadUrlApiV1S3PresignedUploadUrlPost({
        body: { file_name: file.name, file_size: file.size, content_type: contentType },
        headers: { Authorization: `Bearer ${token}` },
      });
      if (presignError || !data?.upload_url || !data.file_key) {
        throw new Error(detailFromError(presignError, "Could not prepare the contact-list upload."));
      }
      const uploadResponse = await fetch(data.upload_url, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": contentType },
      });
      if (!uploadResponse.ok) throw new Error("The contact list could not be uploaded. Please try again.");

      const contactFile = { file_key: data.file_key, file_name: file.name, source_type: sourceType };
      const stepAnswers = { ...(answers["7"] ?? {}), contact_file: contactFile };
      setAnswers((previous) => ({
        ...previous,
        "7": {
          ...stepAnswers,
        },
      }));
      const setupResponse = await saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut({
        headers: { Authorization: `Bearer ${token}` },
        body: { step: 7, current_step: 7, answers: stepAnswers },
      });
      if (setupResponse.error) {
        throw new Error(detailFromError(setupResponse.error, "The file uploaded, but the setup could not save its reference. Continue to retry the save."));
      }
      setSaved(true);
    } catch (err) {
      if (await handleAuthFailure(err)) return;
      setError(err instanceof Error ? err.message : "Could not upload the contact list.");
    } finally {
      setUploadingLeads(false);
    }
  };

  /** Read a call script (PDF, Word, .txt or .md) into the Upload step; it becomes part of the agent's instructions. */
  const loadScriptFile = async (file: File) => {
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!SCRIPT_EXTENSIONS.includes(extension)) {
      setError("Upload the script as a PDF, Word (.docx), .txt or .md file.");
      return;
    }
    if (file.size > SCRIPT_MAX_BYTES) {
      setError("The script file must be 5 MB or smaller.");
      return;
    }
    setError(null);
    setReadingScript(true);
    try {
      let text: string;
      let truncated = false;
      if (["txt", "md", "text"].includes(extension)) {
        text = (await file.text()).replace(/\r\n/g, "\n").trim();
        truncated = text.length > AGENT_SCRIPT_MAX_CHARS;
      } else {
        // PDF and Word files are read on the server; nothing is stored there.
        const response = await client.post<{ 200: { file_name: string; text: string; truncated: boolean } }>({
          ...formDataBodySerializer,
          url: "/api/v1/organizations/setup-onboarding/script-text",
          body: { file },
          headers: { "Content-Type": null, Authorization: `Bearer ${await getAccessToken()}` },
        });
        if (response.error || !response.data) {
          setError(detailFromError(response.error, "Could not read that script file."));
          return;
        }
        text = response.data.text.trim();
        truncated = response.data.truncated;
      }
      if (!text) {
        setError("That script file is empty.");
        return;
      }
      updateAnswer("agent_script", text.slice(0, AGENT_SCRIPT_MAX_CHARS));
      updateAnswer("agent_script_name", file.name);
      if (truncated || text.length > AGENT_SCRIPT_MAX_CHARS) setError(`Only the first ${AGENT_SCRIPT_MAX_CHARS.toLocaleString()} characters of the script were kept.`);
    } catch {
      setError("Could not read that script file. Check your connection and try again.");
    } finally {
      setReadingScript(false);
    }
  };

  const buildWorkflowDefinition = () => {
    const workspace = answers["1"] ?? {};
    const business = answers["2"] ?? {};
    const discovery = answers["3"] ?? {};
    const funnel = answers["4"] ?? {};
    const agent = answers["6"] ?? {};
    const agentName = asString(agent.agent_name, "Fcoused AI Caller").trim();
    const goals = asStringList(discovery.goals);
    const stages = asString(funnel.stages, DEFAULT_FLOW)
      .split(/\r?\n/)
      .map((stage) => stage.trim())
      .filter(Boolean);
    const instructions = [
      `You are ${agentName}, an AI voice agent for ${asString(workspace.business_name, "this business")}. Be transparent that you are an AI assistant; never pretend to be a person.`,
      `Industry: ${asString(business.industry, "Other")}.`,
      selectedBusinessTypes.length ? `Business type: ${selectedBusinessTypes.join(", ")}.` : "",
      selectedUseCase ? `Call purpose: ${selectedUseCase}.` : "",
      asString(workspace.country) ? `Country: ${asString(workspace.country)}.` : "",
      asString(business.business_description) ? `Business description: ${asString(business.business_description)}` : "",
      asString(workspace.website) ? `Business website: ${asString(workspace.website)}` : "",
      asString(workspace.timezone) ? `Business time zone: ${asString(workspace.timezone)}.` : "",
      asString(discovery.offer) ? `Products or services: ${asString(discovery.offer)}` : "",
      asString(discovery.target_customer) ? `Target customers: ${asString(discovery.target_customer)}` : "",
      asString(discovery.lead_owner) ? `Who handles interested leads: ${asString(discovery.lead_owner)}` : "",
      goals.length ? `Primary call goals: ${goals.join("; ")}.` : "",
      asStringList(discovery.questions, DEFAULT_AI_QUESTIONS).filter((question) => question.trim()).length
        ? `Discovery questions to cover naturally: ${asStringList(discovery.questions, DEFAULT_AI_QUESTIONS).filter((question) => question.trim()).join("; ")}.`
        : "",
      asString(discovery.notes) ? `Additional call guidance: ${asString(discovery.notes)}` : "",
      stages.length ? `Follow this lead funnel in order when relevant: ${stages.join(" → ")}.` : "",
      selectedLeadDetails.length ? `Collect or confirm these details only when relevant: ${selectedLeadDetails.join(", ")}.` : "",
      `Channels selected for this workspace: ${asStringList(answers["5"]?.selected_channels, answers["5"]?.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"]).map((channel) => CONTACT_CHANNELS.find((option) => option.id === channel)?.title ?? channel).join(", ")}. The customer still needs to connect the required providers and explicitly launch any campaign.`,
      `Supported languages selected for this agent: ${selectedLanguages.join(", ") || "English"}. Start in the caller's language and switch if they ask. Keep each reply concise and ask one question at a time.`,
      `Preferred speaking style: ${asString(agent.voice_style, "feminine")}. This is conversation guidance; the synthesized voice is selected in the connected model configuration.`,
      asString(agent.instructions, DEFAULT_AGENT_INSTRUCTIONS),
      (() => {
        const flow = asCallFlow(agent.call_flow);
        const greetingLine = asString(agent.opening_line, `Hello, I’m ${agentName}, the AI voice assistant for ${asString(workspace.business_name, "your business")}. How can I help you today?`).trim();
        return [
          "Call flow:",
          `Opening: ${greetingLine}`,
          `Product or service explanation: ${flow.pitch}`,
          `Interest check: ${flow.interest_check}`,
          `If interested: ${[flow.interested, ...flow.interested_steps].filter(Boolean).join(" Then: ")}`,
          `If not interested: ${[flow.not_interested, ...flow.not_interested_steps].filter(Boolean).join(" Then: ")}`,
          `Next step: ${flow.next_step}`,
        ].join("\n");
      })(),
      asString(answers["7"]?.agent_script).trim()
        ? `Call script provided by the business. Follow its order, wording and answers closely, adapting naturally to what the caller says. If the script conflicts with the rules below, the rules win:\n${asString(answers["7"]?.agent_script).trim()}`
        : "",
      "Never invent prices, availability, appointments, or completed actions. Confirm important details with the caller. Respect requests to stop or call back later. Do not request sensitive personal information unless the business has a clear, approved need for it.",
    ].filter(Boolean).join("\n\n");
    const greeting = asString(agent.opening_line, `Hello, I’m ${agentName}, the AI voice assistant for ${asString(workspace.business_name, "your business")}. How can I help you today?`).trim();

    return {
      nodes: [{
        id: "1",
        type: "startCall",
        position: { x: 175, y: 60 },
        data: {
          name: agentName,
          greeting,
          prompt: instructions,
          allow_interrupt: true,
          invalid: false,
          validationMessage: null,
          add_global_prompt: false,
          delayed_start: false,
          is_start: true,
          selected_through_edge: false,
          hovered_through_edge: false,
          extraction_enabled: false,
          selected: false,
          dragging: false,
        },
      }],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    };
  };

  const finishSetup = async () => {
    const requiredFields: Array<[boolean, string]> = [
      [!!asString(answers["1"]?.business_name).trim(), "Enter a workspace name."],
      [!!asString(answers["2"]?.industry) && asStringList(answers["2"]?.business_types).length > 0, "Choose your industry and at least one business type."],
      [!!asString(answers["3"]?.use_case), "Choose what the AI caller should help with."],
      [asString(answers["4"]?.stages, DEFAULT_FLOW).split(/\r?\n/).some((stage) => stage.trim()), "Add at least one funnel stage."],
      [asStringList(answers["5"]?.selected_channels, answers["5"]?.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"]).length > 0, "Choose at least one contact channel."],
      [!!asString(answers["6"]?.agent_name, "Fcoused Voice Agent").trim(), "Give your AI caller a name."],
      [answers["8"]?.accepted_terms === true, "Review and accept the Terms of Service."],
    ];
    const firstMissing = requiredFields.find(([valid]) => !valid);
    if (firstMissing) {
      setError(firstMissing[1]);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const token = await getAccessToken();
      let workflowId = createdWorkflowId;
      const alreadySavedWorkflowId = Number(answers["9"]?.workflow_id);
      if (!workflowId && Number.isInteger(alreadySavedWorkflowId) && alreadySavedWorkflowId > 0) {
        workflowId = alreadySavedWorkflowId;
      }

      if (!workflowId) {
        const agent = answers["6"] ?? {};
        const business = answers["1"] ?? {};
        const workflowName = `${asString(agent.agent_name, "Fcoused AI Caller").trim()} · ${asString(business.business_name, "New workspace").trim()}`.slice(0, 120);
        const createResponse = await createWorkflowApiV1WorkflowCreateDefinitionPost({
          headers: { Authorization: `Bearer ${token}` },
          body: { name: workflowName, workflow_definition: buildWorkflowDefinition() },
        });
        if (createResponse.error || !createResponse.data?.id) {
          throw new Error(detailFromError(createResponse.error, "Could not create your AI caller."));
        }
        workflowId = createResponse.data.id;
        setCreatedWorkflowId(workflowId);
        setAnswers((previous) => ({
          ...previous,
          "9": { ...(previous["9"] ?? {}), workflow_id: workflowId },
        }));
      }

      const saveResponse = await saveOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingPut({
        headers: { Authorization: `Bearer ${token}` },
        body: {
          step: 9,
          current_step: 9,
          completed_step: 9,
          answers: { ...(answers["9"] ?? {}), workflow_id: workflowId },
        },
      });
      if (saveResponse.error) throw new Error(detailFromError(saveResponse.error, "Your agent was created, but setup progress could not be saved. Please retry."));
      const completeResponse = await finishOrganizationSetupOnboardingApiV1OrganizationsSetupOnboardingCompletePost({
        headers: { Authorization: `Bearer ${token}` },
      });
      if (completeResponse.error) throw new Error(detailFromError(completeResponse.error, "Could not finish setup."));
      // Save the campaign planned in Channels as a draft. Setup is already
      // complete, so a failure here must not block the user from their agent.
      if (campaignPlanned) {
        try {
          await channelCampaignApi.create(getAccessToken, {
            name: asString(campaign.campaign_name).trim().slice(0, 160),
            objective: asString(campaign.objective, "lead_generation"),
            channels: (() => {
              const chosen = asStringList(campaign.selected_channels, ["voice_call"]) as ChannelId[];
              return chosen.length ? chosen : ["voice_call"];
            })(),
            audience: asString(campaign.audience) === "crm_stage" && asString(campaign.audience_stage) ? "crm_stage" : "all_leads",
            audience_stage: asString(campaign.audience) === "crm_stage" ? asString(campaign.audience_stage) || null : null,
            message: asString(campaign.message),
            email_subject: asString(campaign.campaign_name).trim().slice(0, 200),
            image_url: null,
            start_date: asString(campaign.start_date) || null,
            window_start: asString(campaign.window_start, "10:00"),
            window_end: asString(campaign.window_end, "19:00"),
            timezone: asString(answers["1"]?.timezone, "Asia/Kolkata"),
            daily_limit: Math.min(10000, Math.max(1, Number(campaign.daily_limit) || 100)),
            workflow_id: workflowId,
            source: "onboarding",
            contact_file: typeof answers["7"]?.contact_file === "object" && answers["7"]?.contact_file !== null ? answers["7"].contact_file as { file_key: string } : null,
          });
        } catch (campaignError) {
          console.warn("Could not save the onboarding campaign draft", campaignError);
        }
      }
      const contactFile = answers["7"]?.contact_file;
      if (contactFile && typeof contactFile === "object") {
        sessionStorage.setItem("fcoused-onboarding-campaign", JSON.stringify({
          workflow_id: workflowId,
          contact_file: contactFile,
          business_name: asString(answers["1"]?.business_name),
          campaign_name: asString(campaign.campaign_name),
        }));
      }
      // Setup ends on the dashboard; its welcome panel links to the agent,
      // the planned campaign and the uploaded leads.
      router.push(`/overview?welcome=1&agent=${workflowId}`);
    } catch (err) {
      if (await handleAuthFailure(err)) return;
      setError(err instanceof Error ? err.message : "Could not finish setup.");
    } finally {
      setSaving(false);
    }
  };

  const toggleListValue = (key: string, value: string, fallback: string[] = []) => {
    const values = asStringList(current[key], fallback);
    updateAnswer(key, values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  };

  const updateFunnel = (stages: string[], colors = stageColors) => {
    setAnswers((previous) => ({
      ...previous,
      "4": { ...(previous["4"] ?? {}), stages: stages.join("\n"), stage_colors: colors },
    }));
    setSaved(false);
  };

  const moveFunnelStage = (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= funnelStages.length) return;
    const nextStages = [...funnelStages];
    const nextColors = [...stageColors];
    [nextStages[index], nextStages[target]] = [nextStages[target], nextStages[index]];
    [nextColors[index], nextColors[target]] = [nextColors[target], nextColors[index]];
    updateFunnel(nextStages, nextColors);
  };

  const updateCallFlow = (key: keyof CallFlowConfig, value: string | string[]) => {
    const nextFlow = { ...callFlow, [key]: value };
    setAnswers((previous) => ({ ...previous, "6": { ...(previous["6"] ?? {}), call_flow: nextFlow } }));
    setSaved(false);
  };
  const updateBranchStep = (branch: "interested_steps" | "not_interested_steps", index: number, value: string) => {
    updateCallFlow(branch, callFlow[branch].map((item, itemIndex) => itemIndex === index ? value : item));
  };
  const addBranchStep = (branch: "interested_steps" | "not_interested_steps") => {
    updateCallFlow(branch, [...callFlow[branch], ""]);
  };

  if (loading || authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
        <div className="flex w-full max-w-sm flex-col items-center rounded-2xl border border-border bg-card p-8 text-center shadow-xl">
          <BrandLogo className="mb-8 h-12 max-w-[210px]" />
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden="true" />
          <p className="mt-5 text-base font-semibold">Preparing your workspace setup</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Your answers and progress will be saved as you go.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="grid min-h-screen grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[370px_minmax(0,1fr)]">
        <aside className="border-b border-border bg-sidebar px-6 py-5 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-8 lg:py-7">
          <div className="flex items-center justify-between gap-4 lg:block">
            <BrandLogo className="h-14 max-w-[220px]" />
            <div className="min-w-0 lg:mt-10">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Workspace setup</p>
              <div className="mt-2 flex items-center justify-between gap-3 text-sm text-secondary-foreground">
                <span>Step {position} of {STEPS.length}</span>
                <span className="rounded-full border border-border px-3 py-1 font-medium text-foreground">{progress}%</span>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-raised">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          </div>

          <nav aria-label="Setup progress" className="mt-6 flex gap-2 overflow-x-auto pb-1 lg:mt-10 lg:block lg:space-y-2 lg:overflow-visible">
            {STEPS.map((item, index) => {
              const number = index + 1;
              const isComplete = completedSteps.includes(item.key);
              const isActive = step === item.key;
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => number < position && void persistStep(item.key)}
                  disabled={number > position || saving}
                  aria-current={isActive ? "step" : undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-3 rounded-xl p-2 text-left transition lg:w-full lg:items-start lg:gap-4 lg:p-3",
                    isActive ? "bg-accent" : "hover:bg-accent/60",
                    number > position && "cursor-default opacity-60",
                  )}
                >
                  <span className={cn(
                    "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
                    isComplete ? "border-success bg-success text-primary-foreground" :
                      isActive ? "border-primary bg-primary text-primary-foreground" : "border-border bg-raised text-muted-foreground",
                  )}>{isComplete ? <Check className="h-4 w-4" /> : number}</span>
                  <span className="hidden min-w-0 lg:block">
                    <span className={cn("block text-sm font-semibold", isActive ? "text-foreground" : isComplete ? "text-secondary-foreground" : "text-muted-foreground")}>{item.title}</span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">{item.description}</span>
                  </span>
                  <span className="whitespace-nowrap text-xs font-medium text-secondary-foreground lg:hidden">{number}. {item.title}</span>
                </button>
              );
            })}
          </nav>
          <div className="mt-6 hidden items-center gap-2 rounded-xl border border-border/60 bg-card p-3 text-xs leading-5 text-muted-foreground lg:flex">
            <ShieldCheck className="h-4 w-4 shrink-0 text-success" />
            Your setup saves as you continue. You can return to it later.
          </div>
        </aside>

        <section className="flex min-h-screen min-w-0 flex-col bg-background">
          <header className="sticky top-0 z-10 flex min-h-[76px] items-center justify-end gap-2 border-b border-border/60 bg-background/95 px-4 backdrop-blur sm:px-8">
            <div className="mr-auto hidden items-center gap-2 text-sm text-success sm:flex">
              {saving ? <span className="text-muted-foreground">Saving…</span> : saved ? <><Check className="h-4 w-4" /> Saved</> : null}
            </div>
            <a href="mailto:helpdesk@fcoused.com?subject=Help%20with%20Fcoused%20setup" className="hidden rounded-lg border border-border px-4 py-2 text-sm font-medium transition hover:bg-accent hover:text-accent-foreground sm:inline-flex sm:items-center sm:gap-2">
              <CircleHelp className="h-4 w-4" /> Need help?
            </a>
            <Button type="button" variant="outline" onClick={() => void saveAndExit()} disabled={saving || uploadingLeads} className="hidden border-border bg-raised text-secondary-foreground hover:bg-accent hover:text-accent-foreground sm:inline-flex">
              Save and exit
            </Button>
            <Button type="button" variant="outline" onClick={() => void logout()} className="border-border bg-raised text-secondary-foreground hover:bg-accent hover:text-accent-foreground" aria-label="Log out">
              <LogOut className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">Log out</span>
            </Button>
          </header>

          <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-5 pb-32 pt-8 sm:px-8 sm:pt-12 lg:px-14">
            <div className="mb-8">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-primary lg:hidden">
                <span>Step {position} of {STEPS.length}</span><ChevronRight className="h-3.5 w-3.5" /><span>{STEPS[position - 1]?.title}</span>
              </div>
              {renderStepHeading(step)}
            </div>

            <div className="flex-1">
              {step === 1 && (
                <div className="grid gap-6">
                  <Field label="Workspace name" htmlFor="setup-company-name">
                    <Input id="setup-company-name" value={asString(current.business_name)} onChange={(event) => updateAnswer("business_name", event.target.value)} placeholder="Your organization" className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                  </Field>
                  <Field label={<>Website <span className="font-normal text-muted-foreground">(optional)</span></>} htmlFor="setup-website" hint="Your agent can use public information from your website when you connect it as a knowledge source.">
                    <Input id="setup-website" value={asString(current.website)} onChange={(event) => updateAnswer("website", event.target.value)} placeholder="https://yourbusiness.com" className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                  </Field>
                  <div className="grid gap-6 sm:grid-cols-2">
                    <Field label="Country" htmlFor="setup-country">
                      <select id="setup-country" value={asString(current.country, "India")} onChange={(event) => updateAnswer("country", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                        {["India", "United States", "United Kingdom", "Canada", "Australia", "Other"].map((country) => <option key={country}>{country}</option>)}
                      </select>
                    </Field>
                    <Field label="Time zone" htmlFor="setup-timezone">
                      <select id="setup-timezone" value={asString(current.timezone, "Asia/Kolkata")} onChange={(event) => updateAnswer("timezone", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                        {["Asia/Kolkata", "UTC", "America/New_York", "America/Los_Angeles", "Europe/London", "Australia/Sydney"].map((zone) => <option key={zone}>{zone}</option>)}
                      </select>
                    </Field>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-6">
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {INDUSTRIES.map((item) => {
                      const active = current.industry === item.title;
                      const Icon = item.icon;
                      return (
                        <button key={item.title} type="button" onClick={() => {
                          if (current.industry !== item.title) updateAnswer("business_types", []);
                          updateAnswer("industry", item.title);
                        }} aria-label={item.title} aria-pressed={active} className={cn("min-h-[172px] rounded-2xl border p-4 text-left transition sm:p-5", active ? "border-primary bg-accent text-accent-foreground ring-1 ring-primary/30 shadow-[0_12px_30px_rgba(0,0,0,0.18)]" : "border-border bg-card hover:border-primary/50 hover:bg-accent/50")}>
                          <span className={cn("mb-4 flex h-11 w-11 items-center justify-center rounded-xl", active ? "bg-primary/15 text-primary" : "bg-raised text-muted-foreground")}>
                            <Icon className="h-5 w-5" aria-hidden="true" />
                          </span>
                          <span className="block text-base font-semibold leading-5 text-foreground">{item.title}</span>
                          <span className="mt-2 block text-sm font-normal leading-5 text-muted-foreground">{item.description}</span>
                          {active && <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary"><Check className="h-3.5 w-3.5" /> Selected</span>}
                        </button>
                      );
                    })}
                  </div>
                  {industry && (
                    <div className="space-y-3">
                      <div>
                        <h2 className="text-lg font-semibold text-foreground">What type of {industry} business is it?</h2>
                        <p className="mt-1 text-sm text-muted-foreground">Pick all that apply.</p>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {(INDUSTRY_TYPES[industry] ?? INDUSTRY_TYPES.Other).map((item) => {
                          const active = selectedBusinessTypes.includes(item.title);
                          return (
                            <button key={item.title} type="button" onClick={() => toggleListValue("business_types", item.title)} aria-pressed={active} className={cn("min-h-24 rounded-xl border p-4 text-left transition", active ? "border-primary bg-accent text-accent-foreground ring-1 ring-primary/30" : "border-border bg-card hover:border-primary/50 hover:bg-accent/50")}>
                              <span className="flex items-start justify-between gap-3"><span className="font-semibold text-foreground">{item.title}</span>{active && <Check className="h-4 w-4 shrink-0 text-primary" />}</span>
                              <span className="mt-2 block text-sm leading-5 text-muted-foreground">{item.description}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <Field label="Describe what your business does" htmlFor="setup-business-description" hint="A short description helps the AI caller use the right context and wording.">
                    <Textarea id="setup-business-description" value={asString(current.business_description)} onChange={(event) => updateAnswer("business_description", event.target.value)} maxLength={2000} rows={4} placeholder="For example: We run a coaching institute that prepares students for entrance exams." className="border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                  </Field>
                </div>
              )}

              {step === 3 && (
                <div className="max-w-4xl space-y-6">
                  <Field label="What should your AI caller help with?" htmlFor="setup-use-case">
                    <select id="setup-use-case" value={asString(current.use_case)} onChange={(event) => updateAnswer("use_case", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                      <option value="">Choose the main call purpose</option>
                      {USE_CASES.map((option) => <option key={option.value} value={option.title}>{option.title}</option>)}
                    </select>
                  </Field>
                  <div className="rounded-2xl border border-border p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-semibold text-foreground">AI discovery questions</h2>
                        <p className="mt-1 text-sm leading-6 text-muted-foreground">Add up to seven questions the caller should ask. Keep only the details your team needs.</p>
                      </div>
                      <span className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground">{discoveryQuestions.filter((question) => question.trim()).length} of 7</span>
                    </div>
                    <div className="mt-5 space-y-3">
                      {discoveryQuestions.map((question, index) => (
                        <div key={`question-${index}`} className="flex items-start gap-3">
                          <Field label={`Question ${index + 1}`} htmlFor={`setup-question-${index}`}>
                            <Input id={`setup-question-${index}`} value={question} maxLength={250} onChange={(event) => updateAnswer("questions", discoveryQuestions.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder="What should the AI ask?" className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                          </Field>
                          {discoveryQuestions.length > 1 && <Button type="button" variant="ghost" aria-label={`Remove question ${index + 1}`} onClick={() => updateAnswer("questions", discoveryQuestions.filter((_, itemIndex) => itemIndex !== index))} className="mt-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground"><X className="h-4 w-4" /></Button>}
                        </div>
                      ))}
                    </div>
                    {discoveryQuestions.length < 7 && <Button type="button" variant="outline" onClick={() => updateAnswer("questions", [...discoveryQuestions, ""])} className="mt-4 border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">+ Add a question</Button>}
                  </div>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="What do you offer?" htmlFor="setup-offer">
                      <Textarea id="setup-offer" value={asString(current.offer)} onChange={(event) => updateAnswer("offer", event.target.value)} rows={3} placeholder="Products, services, programs or roles" className="border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                    </Field>
                    <Field label="Who are your customers or candidates?" htmlFor="setup-target-customer">
                      <Textarea id="setup-target-customer" value={asString(current.target_customer)} onChange={(event) => updateAnswer("target_customer", event.target.value)} rows={3} placeholder="Describe the people your caller will speak with" className="border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                    </Field>
                  </div>
                  <p className="text-sm font-medium text-foreground">What should it learn from each call?</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {GOALS.map((goal) => {
                      const active = selectedGoals.includes(goal);
                      return <button key={goal} type="button" onClick={() => toggleListValue("goals", goal)} className={cn("flex min-h-14 items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition", active ? "border-primary/50 bg-accent" : "border-border hover:bg-accent hover:text-accent-foreground")}><span className={cn("flex h-5 w-5 items-center justify-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{active && <Check className="h-3.5 w-3.5" />}</span><span>{goal}</span></button>;
                    })}
                  </div>
                  <Field label="Who should handle interested leads? (optional)" htmlFor="setup-lead-owner">
                    <Input id="setup-lead-owner" value={asString(current.lead_owner)} onChange={(event) => updateAnswer("lead_owner", event.target.value)} placeholder="You, your sales team, the hiring manager…" className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                  </Field>
                  <Field label="Anything else the caller should know? (optional)" htmlFor="setup-goal-notes">
                    <Textarea id="setup-goal-notes" value={asString(current.notes)} onChange={(event) => updateAnswer("notes", event.target.value)} maxLength={1000} rows={3} placeholder="Important rules, questions, or a successful call outcome." className="border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                  </Field>
                </div>
              )}

              {step === 4 && (
                <div className="max-w-3xl space-y-5">
                  <p className="text-sm leading-6 text-muted-foreground">Confirm and organize the stages your leads move through. You can rename them, change their order and color, or add another stage.</p>
                  <div className="space-y-3">
                    {funnelStages.map((stage, index) => (
                      <div key={`stage-${index}`} className="flex items-center gap-2 rounded-xl border border-border bg-card p-2 sm:gap-3 sm:p-3">
                        <div className="flex shrink-0 flex-col gap-1">
                          <Button type="button" variant="ghost" size="icon" aria-label={`Move stage ${index + 1} up`} disabled={index === 0} onClick={() => moveFunnelStage(index, -1)} className="h-7 w-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground"><ArrowUp className="h-3.5 w-3.5" /></Button>
                          <Button type="button" variant="ghost" size="icon" aria-label={`Move stage ${index + 1} down`} disabled={index === funnelStages.length - 1} onClick={() => moveFunnelStage(index, 1)} className="h-7 w-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground"><ArrowDown className="h-3.5 w-3.5" /></Button>
                        </div>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-raised text-sm font-semibold text-secondary-foreground">{index + 1}</span>
                        <Input aria-label={`Stage ${index + 1}`} value={stage} maxLength={60} onChange={(event) => updateFunnel(funnelStages.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder="Stage name" className="h-11 min-w-0 flex-1 border-border bg-raised text-foreground" />
                        <input type="color" aria-label={`Color for stage ${index + 1}`} value={stageColors[index] ?? DEFAULT_STAGE_COLORS[index % DEFAULT_STAGE_COLORS.length]} onChange={(event) => {
                          const nextColors = [...stageColors];
                          nextColors[index] = event.target.value;
                          updateFunnel(funnelStages, nextColors);
                        }} className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-border bg-raised p-1" />
                        <Button type="button" variant="ghost" size="icon" aria-label={`Remove stage ${index + 1}`} disabled={funnelStages.length <= 1} onClick={() => updateFunnel(funnelStages.filter((_, itemIndex) => itemIndex !== index), stageColors.filter((_, itemIndex) => itemIndex !== index))} className="h-10 w-10 shrink-0 text-destructive hover:bg-destructive/10"><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    ))}
                  </div>
                  {funnelStages.length < 15 && <Button type="button" variant="outline" onClick={() => updateFunnel([...funnelStages, "New stage"], [...stageColors, DEFAULT_STAGE_COLORS[funnelStages.length % DEFAULT_STAGE_COLORS.length]])} className="border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">+ Add stage</Button>}
                  <div>
                    <p className="text-sm font-medium text-foreground">Details to capture during calls</p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {LEAD_DETAILS.map((item) => {
                        const active = selectedLeadDetails.includes(item);
                        return <button key={item} type="button" onClick={() => toggleListValue("lead_details", item, ["Name", "Phone number", "What they need"])} className={cn("flex min-h-12 items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition", active ? "border-primary/50 bg-accent" : "border-border hover:bg-accent hover:text-accent-foreground")}><span className={cn("flex h-5 w-5 items-center justify-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{active && <Check className="h-3.5 w-3.5" />}</span>{item}</button>;
                      })}
                    </div>
                  </div>
                  <section className="space-y-4 border-t border-border pt-6" aria-labelledby="setup-crm-heading">
                    <div>
                      <h2 id="setup-crm-heading" className="text-lg font-semibold text-foreground">Where should Fcoused manage your leads?</h2>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">Your lead stages will be available in the built-in CRM. If you use another CRM, choose it here; an external connector can be configured when available.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        { id: "fcoused_builtin", title: "Built-in Fcoused CRM", description: "Manage contacts, owners, and this lead pipeline inside your Fcoused workspace. No separate CRM subscription.", icon: Building2, badge: "Recommended" },
                        { id: "connect_later", title: "Connect an existing CRM later", description: "Select this if you use HubSpot, Salesforce, Zoho, or another CRM. This saves your preference; syncing needs a connector and account setup.", icon: ArrowLeftRight, badge: null },
                      ].map((option) => {
                        const Icon = option.icon;
                        const active = crmMode === option.id;
                        return (
                          <button key={option.id} type="button" aria-pressed={active} onClick={() => updateAnswer("crm_mode", option.id)} className={cn("flex min-h-32 items-start gap-4 rounded-2xl border p-4 text-left transition sm:p-5", active ? "border-primary bg-accent ring-1 ring-primary/30" : "border-border bg-card hover:border-primary/50 hover:bg-accent/50")}>
                            <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-xl", active ? "bg-primary/15 text-primary" : "bg-raised text-muted-foreground")}><Icon className="h-6 w-6" aria-hidden="true" /></span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2 font-semibold text-foreground">{option.title}<span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{active && <Check className="h-3.5 w-3.5" />}</span></span>
                              {option.badge && <span className="mt-1 inline-flex rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">{option.badge}</span>}
                              <span className="mt-2 block text-sm leading-5 text-muted-foreground">{option.description}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </div>
              )}

              {step === 5 && (
                <div className="max-w-5xl space-y-10">
                  <section className="space-y-4" aria-labelledby="setup-channels-heading">
                    <div>
                      <h2 id="setup-channels-heading" className="text-lg font-semibold text-foreground">Which channels do you want to use?</h2>
                      <p className="mt-1 text-sm text-muted-foreground">Choose all that apply, including social media. You connect each provider or account after setup.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {CONTACT_CHANNELS.map((channel) => {
                        const active = selectedChannels.includes(channel.id);
                        return (
                          <button key={channel.id} type="button" aria-pressed={active} onClick={() => updateAnswer("selected_channels", active ? selectedChannels.filter((item) => item !== channel.id) : [...selectedChannels, channel.id])} className={cn("flex min-h-24 items-start gap-4 rounded-2xl border p-4 text-left transition", active ? "border-primary bg-accent ring-1 ring-primary/30" : "border-border bg-card hover:border-primary/50 hover:bg-accent/50")}>
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-raised"><ChannelMark id={channel.id} /></span>
                            <span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2 font-semibold text-foreground">{channel.title}<span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{active && <Check className="h-3.5 w-3.5" />}</span></span><span className="mt-1 block text-sm leading-5 text-muted-foreground">{channel.description}</span></span>
                          </button>
                        );
                      })}
                    </div>
                    {selectedChannels.some((channel) => SOCIAL_CHANNEL_IDS.includes(channel)) && (
                      <div className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
                        {CONTACT_CHANNELS.filter((channel) => channel.social && selectedChannels.includes(channel.id)).map((channel) => (
                          <Field key={channel.id} label={channel.social!.label} htmlFor={`setup-${channel.id}`}>
                            <Input id={`setup-${channel.id}`} maxLength={200} value={asString(current[channel.social!.field])} onChange={(event) => updateAnswer(channel.social!.field, event.target.value)} placeholder={channel.social!.placeholder} className="h-11 border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                          </Field>
                        ))}
                        <p className="text-sm leading-6 text-muted-foreground sm:col-span-3">Saved so your team knows which accounts to connect. Nothing is posted and no ads run until you connect each account and launch a campaign.</p>
                      </div>
                    )}
                    {selectedChannels.includes("whatsapp") && (
                      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                        <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-foreground">
                          <input type="checkbox" checked={current.whatsapp_summaries === true} onChange={(event) => updateAnswer("whatsapp_summaries", event.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
                          <span>Send call summaries and lead details to my team on WhatsApp once it is connected.</span>
                        </label>
                        {current.whatsapp_summaries === true && <Field label="Team WhatsApp number (optional)" htmlFor="setup-whatsapp-number" hint="Include the country code, for example +91 98765 43210."><Input id="setup-whatsapp-number" value={asString(current.whatsapp_number)} onChange={(event) => updateAnswer("whatsapp_number", event.target.value)} placeholder="+91 98765 43210" className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" /></Field>}
                      </div>
                    )}
                  </section>

                  <section className="space-y-5 rounded-2xl border border-border bg-card/60 p-5 sm:p-6" aria-labelledby="setup-campaign-heading">
                    <div>
                      <h2 id="setup-campaign-heading" className="text-lg font-semibold text-foreground">Your first campaign</h2>
                      <p className="mt-1 text-sm text-muted-foreground">Saved as a draft on these channels. You review and launch it after setup.</p>
                    </div>
                    <div className="grid gap-5 sm:grid-cols-2">
                      <Field label="Campaign name" htmlFor="setup-campaign-name"><Input id="setup-campaign-name" maxLength={120} value={asString(current.campaign_name)} onChange={(event) => updateAnswer("campaign_name", event.target.value)} placeholder={`${businessName} launch campaign`} className="h-12 border-border bg-raised text-foreground placeholder:text-muted-foreground" /></Field>
                      <Field label="Who should it reach?" htmlFor="setup-campaign-audience">
                        <select id="setup-campaign-audience" value={asString(current.audience, "uploaded_leads")} onChange={(event) => updateAnswer("audience", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                          {CAMPAIGN_AUDIENCES.map((audience) => <option key={audience.id} value={audience.id}>{audience.title}</option>)}
                        </select>
                      </Field>
                      {asString(current.audience) === "crm_stage" && (
                        <Field label="Funnel stage" htmlFor="setup-campaign-stage">
                          <select id="setup-campaign-stage" value={asString(current.audience_stage, campaignStages[0] ?? "")} onChange={(event) => updateAnswer("audience_stage", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                            {campaignStages.map((stage) => <option key={stage} value={stage}>{stage}</option>)}
                          </select>
                        </Field>
                      )}
                    </div>
                    <div className="space-y-2">
                      <p className="text-sm font-medium text-foreground">Goal</p>
                      <div className="flex flex-wrap gap-2">
                        {CAMPAIGN_OBJECTIVES.map((objective) => {
                          const active = asString(current.objective, "lead_generation") === objective.id;
                          return <button key={objective.id} type="button" aria-pressed={active} title={objective.description} onClick={() => updateAnswer("objective", objective.id)} className={cn("rounded-full border px-4 py-2 text-sm font-medium transition", active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-raised text-secondary-foreground hover:border-primary/50")}>{objective.title}</button>;
                        })}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Field label="Campaign message (optional)" htmlFor="setup-campaign-message" hint="Starting text for WhatsApp, email, SMS and social posts. Calls follow your agent's call flow and script.">
                        <Textarea id="setup-campaign-message" rows={3} maxLength={2000} value={campaignMessage} onChange={(event) => updateAnswer("message", event.target.value)} placeholder="Hi {name}, we’re helping businesses like yours…" className="border-border bg-raised text-foreground placeholder:text-muted-foreground" />
                      </Field>
                      {selectedChannels.includes("linkedin") && <p className={cn("text-xs", campaignMessage.length > LINKEDIN_POST_LIMIT ? "font-medium text-destructive" : "text-muted-foreground")}>{campaignMessage.length}/{LINKEDIN_POST_LIMIT} characters for LinkedIn</p>}
                    </div>
                    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                      <Field label="Start date" htmlFor="setup-campaign-start"><Input id="setup-campaign-start" type="date" value={asString(current.start_date)} onChange={(event) => updateAnswer("start_date", event.target.value)} className="h-12 border-border bg-raised text-foreground" /></Field>
                      <Field label="Contact from" htmlFor="setup-campaign-from"><Input id="setup-campaign-from" type="time" value={asString(current.window_start, "10:00")} onChange={(event) => updateAnswer("window_start", event.target.value)} className="h-12 border-border bg-raised text-foreground" /></Field>
                      <Field label="Contact until" htmlFor="setup-campaign-until"><Input id="setup-campaign-until" type="time" value={asString(current.window_end, "19:00")} onChange={(event) => updateAnswer("window_end", event.target.value)} className="h-12 border-border bg-raised text-foreground" /></Field>
                      <Field label="Daily limit" htmlFor="setup-campaign-limit"><Input id="setup-campaign-limit" type="number" min={1} max={10000} value={asString(current.daily_limit, "100")} onChange={(event) => updateAnswer("daily_limit", event.target.value)} className="h-12 border-border bg-raised text-foreground" /></Field>
                    </div>
                  </section>

                  <div className="flex items-start gap-3 rounded-xl bg-raised p-4 text-sm leading-6 text-secondary-foreground">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    <p>Your selections are saved as setup preferences. No calls, messages, emails, SMS, posts or ads go out until you connect the required providers and accounts and explicitly start a campaign.</p>
                  </div>
                </div>
              )}

              {step === 6 && (
                <div className="grid max-w-4xl gap-6">
                  <div className="grid gap-6 sm:grid-cols-2">
                    <Field label="Agent name" htmlFor="setup-agent-name">
                      <Input id="setup-agent-name" value={asString(current.agent_name, "Fcoused Voice Agent")} onChange={(event) => updateAnswer("agent_name", event.target.value)} className="h-12 border-border bg-raised text-foreground" />
                    </Field>
                    <Field label="Speaking style preference" htmlFor="setup-voice-style" hint="This guides the caller’s language and persona. The connected voice provider supplies the final synthesized voice.">
                      <select id="setup-voice-style" value={asString(current.voice_style, "feminine")} onChange={(event) => updateAnswer("voice_style", event.target.value)} className="h-12 w-full rounded-md border border-border bg-raised px-3 text-sm text-foreground">
                        <option value="feminine">Feminine</option><option value="masculine">Masculine</option><option value="neutral">Neutral</option>
                      </select>
                    </Field>
                  </div>
                  <div>
                    <Label className="text-sm font-medium text-foreground">Languages</Label>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {LANGUAGES.map((language) => {
                        const active = selectedLanguages.includes(language);
                        return <button key={language} type="button" onClick={() => toggleListValue("languages", language, ["English"])} className={cn("rounded-full border px-4 py-2 text-sm transition", active ? "border-primary bg-accent text-accent-foreground" : "border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground")}>{language}</button>;
                      })}
                    </div>
                  </div>
                  <Field label="Opening line" htmlFor="setup-opening-line" hint="This is the first thing the agent says when the call begins.">
                    <Input id="setup-opening-line" value={asString(current.opening_line, "Hi, I’m the Fcoused voice agent. How can I help you today?")} onChange={(event) => updateAnswer("opening_line", event.target.value)} className="h-12 border-border bg-raised text-foreground" />
                  </Field>
                  <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div><h2 className="font-semibold text-foreground">Call flow</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Shape what the caller says and how it responds to each path. You can refine the workflow after setup.</p></div>
                      <span className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground">Editable script</span>
                    </div>
                    <div className="mt-5 space-y-5">
                      <Field label="1. Product or service pitch" htmlFor="setup-call-pitch"><Textarea id="setup-call-pitch" value={callFlow.pitch} onChange={(event) => updateCallFlow("pitch", event.target.value)} rows={3} className="border-border bg-raised text-foreground" /></Field>
                      <Field label="2. Ask this question to choose a path" htmlFor="setup-interest-check"><Input id="setup-interest-check" value={callFlow.interest_check} onChange={(event) => updateCallFlow("interest_check", event.target.value)} className="h-12 border-border bg-raised text-foreground" /></Field>
                      <div className="grid gap-4 lg:grid-cols-2">
                        <div className="space-y-3 rounded-xl border border-success/25 bg-success/5 p-4">
                          <Field label="3. If the caller is interested" htmlFor="setup-interested-path"><Textarea id="setup-interested-path" value={callFlow.interested} onChange={(event) => updateCallFlow("interested", event.target.value)} rows={3} className="border-border bg-raised text-foreground" /></Field>
                          {callFlow.interested_steps.map((item, index) => <div key={`interested-${index}`} className="flex items-start gap-2"><Field label={`Extra interested step ${index + 1}`} htmlFor={`setup-interested-extra-${index}`}><Textarea id={`setup-interested-extra-${index}`} value={item} onChange={(event) => updateBranchStep("interested_steps", index, event.target.value)} rows={2} className="border-border bg-raised text-foreground" /></Field><Button type="button" variant="ghost" size="icon" aria-label={`Remove interested step ${index + 1}`} onClick={() => updateCallFlow("interested_steps", callFlow.interested_steps.filter((_, itemIndex) => itemIndex !== index))} className="mt-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground"><X className="h-4 w-4" /></Button></div>)}
                          <Button type="button" variant="outline" onClick={() => addBranchStep("interested_steps")} className="border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">+ Add an interested step</Button>
                        </div>
                        <div className="space-y-3 rounded-xl border border-border bg-raised/50 p-4">
                          <Field label="4. If the caller is not interested" htmlFor="setup-not-interested-path"><Textarea id="setup-not-interested-path" value={callFlow.not_interested} onChange={(event) => updateCallFlow("not_interested", event.target.value)} rows={3} className="border-border bg-card text-foreground" /></Field>
                          {callFlow.not_interested_steps.map((item, index) => <div key={`not-interested-${index}`} className="flex items-start gap-2"><Field label={`Extra not-interested step ${index + 1}`} htmlFor={`setup-not-interested-extra-${index}`}><Textarea id={`setup-not-interested-extra-${index}`} value={item} onChange={(event) => updateBranchStep("not_interested_steps", index, event.target.value)} rows={2} className="border-border bg-card text-foreground" /></Field><Button type="button" variant="ghost" size="icon" aria-label={`Remove not-interested step ${index + 1}`} onClick={() => updateCallFlow("not_interested_steps", callFlow.not_interested_steps.filter((_, itemIndex) => itemIndex !== index))} className="mt-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground"><X className="h-4 w-4" /></Button></div>)}
                          <Button type="button" variant="outline" onClick={() => addBranchStep("not_interested_steps")} className="border-border text-secondary-foreground hover:bg-accent hover:text-accent-foreground">+ Add a not-interested step</Button>
                        </div>
                      </div>
                      <Field label="5. Agreed next step" htmlFor="setup-next-step"><Textarea id="setup-next-step" value={callFlow.next_step} onChange={(event) => updateCallFlow("next_step", event.target.value)} rows={3} className="border-border bg-raised text-foreground" /></Field>
                    </div>
                  </div>
                  <Field label="Agent instructions" htmlFor="setup-agent-instructions" hint="Use short, specific rules. You can edit these after setup.">
                    <Textarea id="setup-agent-instructions" value={asString(current.instructions, DEFAULT_AGENT_INSTRUCTIONS)} onChange={(event) => updateAnswer("instructions", event.target.value)} rows={5} className="border-border bg-raised text-foreground" />
                  </Field>
                  <div className="flex items-start gap-3 rounded-xl border border-border bg-raised p-4 text-sm leading-6 text-secondary-foreground">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    <p>Your voice and language preferences are saved with the agent. You can finish provider-specific voice selection when you review the agent after this guided setup.</p>
                  </div>
                </div>
              )}

              {step === 7 && (
                <div className="max-w-3xl space-y-5">
                  <div className="rounded-2xl border-2 border-dashed border-border bg-card/70 p-6 text-center sm:p-10">
                    <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-raised text-primary shadow-sm"><Upload className="h-5 w-5" /></span>
                    <h2 className="mt-4 text-lg font-semibold">Upload a CSV or Excel contact list</h2>
                    <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">We’ll securely store the file for your first campaign. Include a phone_number column and format phone numbers with the country code. You can also upload it later.</p>
                    <label className="mt-5 inline-flex cursor-pointer items-center justify-center rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary-hover">
                      {uploadingLeads ? "Uploading…" : "Choose contact file"}
                      <input type="file" accept=".csv,.xlsx" disabled={uploadingLeads} className="sr-only" onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void uploadLeadFile(file);
                      }} />
                    </label>
                    <p className="mt-3 text-xs text-muted-foreground">CSV or XLSX · max 10 MB</p>
                  </div>
                  {typeof current.contact_file === "object" && current.contact_file !== null && (
                    <div className="flex items-center gap-3 rounded-xl border border-success/30 bg-success/10 p-4 text-sm text-success">
                      <Check className="h-5 w-5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{asString((current.contact_file as Record<string, unknown>).file_name, "Contact list uploaded")}</span>
                      <span className="text-xs text-success">Uploaded</span>
                    </div>
                  )}
                  <section className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6" aria-labelledby="setup-script-heading">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 id="setup-script-heading" className="text-lg font-semibold text-foreground">Your agent’s call script (optional)</h2>
                        <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">Upload or paste the script your team uses. Your AI caller will follow its order and wording on every call.</p>
                      </div>
                      <input ref={scriptInputRef} type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" className="hidden" aria-label="Choose script file" onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) void loadScriptFile(file);
                      }} />
                      <Button type="button" variant="outline" disabled={readingScript} onClick={() => scriptInputRef.current?.click()} className="border-border bg-raised text-foreground hover:bg-accent">{readingScript ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{readingScript ? "Reading script…" : "Upload script file"}</Button>
                    </div>
                    {asString(current.agent_script_name) && (
                      <div className="flex items-center gap-3 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
                        <Check className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{asString(current.agent_script_name)}</span>
                        <button type="button" aria-label="Remove script" onClick={() => { updateAnswer("agent_script", ""); updateAnswer("agent_script_name", ""); }} className="rounded p-1 hover:bg-success/20"><X className="h-4 w-4" /></button>
                      </div>
                    )}
                    <Field label="Script" htmlFor="setup-agent-script" hint={`PDF, Word, .txt or .md file, or paste text · ${asString(current.agent_script).length.toLocaleString()}/${AGENT_SCRIPT_MAX_CHARS.toLocaleString()} characters`}>
                      <Textarea id="setup-agent-script" rows={8} maxLength={AGENT_SCRIPT_MAX_CHARS} value={asString(current.agent_script)} onChange={(event) => updateAnswer("agent_script", event.target.value)} placeholder={"Agent: Hi, this is Priya from growqr. Is this a good time?\nIf yes: …\nIf busy: Ask for a better time to call back…"} className="border-border bg-raised font-mono text-sm text-foreground placeholder:text-muted-foreground" />
                    </Field>
                  </section>
                  <div className="space-y-4">
                    <div className="flex items-start gap-3 rounded-xl bg-raised p-4 text-sm leading-6 text-secondary-foreground"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><p>Only upload contacts you are authorized to contact. Uploading the file does not start calls; you will review and start a campaign separately.</p></div>
                    <div className="rounded-xl border border-border bg-card p-4 sm:p-5"><h3 className="font-semibold text-foreground">Facebook and Instagram lead ads</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">You can connect Meta lead forms from Integrations after setup. This wizard does not connect your Facebook account or start importing leads.</p></div>
                  </div>
                </div>
              )}

              {step === 8 && (
                <div className="max-w-4xl space-y-5">
                  <div className="rounded-2xl border border-border p-5 sm:p-7">
                    <h2 className="text-lg font-semibold">Terms of Service</h2>
                    <p className="mt-3 text-sm leading-7 text-secondary-foreground">Before creating an agent or importing contacts, review the Fcoused Terms of Service. You are responsible for having the required permission to contact people in your lead list and for following applicable calling, messaging, privacy, and recording rules.</p>
                    <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary underline">Read the Terms of Service<ChevronRight className="h-4 w-4" /></a>
                  </div>
                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-4 text-sm leading-6">
                    <input type="checkbox" checked={current.accepted_terms === true} onChange={(event) => updateAnswer("accepted_terms", event.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
                    <span>I have reviewed and agree to the Fcoused Terms of Service. I confirm that I have the necessary rights and consent to contact any leads I upload and will follow applicable laws and opt-out requests.</span>
                  </label>
                </div>
              )}

              {step === 9 && (
                <div className="max-w-4xl space-y-5">
                  <div className="rounded-2xl border border-success/30 bg-success/10 p-5 sm:p-6">
                    <div className="flex items-start gap-4">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-success text-primary-foreground"><Check className="h-6 w-6" /></span>
                      <div><p className="text-lg font-semibold">Review your setup</p><p className="mt-1 text-sm leading-6 text-secondary-foreground">We’ll create your voice agent from these answers. It will not place calls until you configure a provider and explicitly start a campaign.</p></div>
                    </div>
                  </div>
                  <div className="divide-y divide-border rounded-xl border border-border">
                    <SummaryRow label="Workspace" value={`${businessName} · ${asString(answers["1"]?.timezone, "Asia/Kolkata")}`} />
                    <SummaryRow label="Industry" value={`${industry || "Not selected"}${selectedBusinessTypes.length ? ` · ${selectedBusinessTypes.join(", ")}` : ""}`} />
                    <SummaryRow label="Call purpose" value={selectedUseCase || "Not selected"} />
                    <SummaryRow label="AI questions" value={asStringList(answers["3"]?.questions, DEFAULT_AI_QUESTIONS).filter((question) => question.trim()).join(" · ") || "No questions added"} />
                    <SummaryRow label="Agent goals" value={selectedGoals.length ? selectedGoals.join(", ") : "No goals selected"} />
                    <SummaryRow label="Funnel" value={asString(answers["4"]?.stages, DEFAULT_FLOW).split(/\r?\n/).map((item) => item.trim()).filter(Boolean).join(" → ")} />
                    <SummaryRow label="CRM" value={asString(answers["4"]?.crm_mode, "fcoused_builtin") === "connect_later" ? "Connect an existing CRM after setup" : "Built-in Fcoused CRM"} />
                    <SummaryRow label="Contact channels" value={asStringList(answers["5"]?.selected_channels, answers["5"]?.whatsapp_summaries === true ? ["voice_call", "whatsapp"] : ["voice_call"]).map((channel) => CONTACT_CHANNELS.find((option) => option.id === channel)?.title ?? channel).join(", ") || "Not selected"} />
                    {answers["5"]?.whatsapp_summaries === true && <SummaryRow label="WhatsApp follow-up" value={`Call summaries${asString(answers["5"]?.whatsapp_number) ? ` · ${asString(answers["5"]?.whatsapp_number)}` : " · number to be added"} · connect account to enable`} />}
                    <SummaryRow label="AI caller" value={`${asString(answers["6"]?.agent_name, "Fcoused Voice Agent")} · ${selectedLanguages.join(", ") || "English"}`} />
                    <SummaryRow label="Call flow" value={`Pitch: ${agentCallFlow.pitch} · Interested: ${agentCallFlow.interested} · Not interested: ${agentCallFlow.not_interested}`} />
                    {campaignPlanned && <SummaryRow label="Campaign" value={`${asString(campaign.campaign_name)} · ${CAMPAIGN_OBJECTIVES.find((objective) => objective.id === asString(campaign.objective, "lead_generation"))?.title ?? ""} · ${CAMPAIGN_AUDIENCES.find((audience) => audience.id === asString(campaign.audience, "uploaded_leads"))?.title ?? ""} · draft`} />}
                    {CONTACT_CHANNELS.some((channel) => channel.social && asString(campaign[channel.social.field])) && <SummaryRow label="Social accounts" value={CONTACT_CHANNELS.filter((channel) => channel.social && asString(campaign[channel.social.field])).map((channel) => `${channel.title}: ${asString(campaign[channel.social!.field])}`).join(" · ")} />}
                    <SummaryRow label="Agent script" value={asString(answers["7"]?.agent_script) ? `${asString(answers["7"]?.agent_script_name, "Pasted script")} · ${asString(answers["7"]?.agent_script).length.toLocaleString()} characters` : "Not added — the agent follows your call flow"} />
                    <SummaryRow label="Lead list" value={typeof answers["7"]?.contact_file === "object" && answers["7"]?.contact_file !== null ? asString((answers["7"].contact_file as Record<string, unknown>).file_name, "Uploaded") : "Not uploaded"} />
                  </div>
                  <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm leading-6 text-foreground">
                    <p className="font-semibold">Before making real calls</p>
                    <p className="mt-1">Creating the agent will open its workspace for a final review. Connect an AI model and call provider before publishing; no calls start automatically. Uploaded leads are kept for a campaign and are never called automatically.</p>
                  </div>
                </div>
              )}
            </div>

            {error && <p role="alert" className="mt-6 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
          </main>

          <footer className="fixed bottom-0 right-0 z-20 flex w-full items-center justify-between gap-3 border-t border-border bg-raised/95 px-5 py-4 backdrop-blur sm:px-8 lg:left-[320px] lg:w-[calc(100%-320px)] xl:left-[370px] xl:w-[calc(100%-370px)]">
            <div className="flex items-center gap-2">
              {step > 1 && <Button type="button" variant="ghost" onClick={() => void goBack()} disabled={saving} className="text-secondary-foreground hover:bg-accent hover:text-accent-foreground"><ArrowLeft className="mr-2 h-4 w-4" /> Back</Button>}
              <span className="hidden text-xs text-muted-foreground sm:inline">{saved && !saving ? "Saved" : ""}</span>
            </div>
            <div className="flex items-center gap-3">
              {(step === 5 || step === 7) && <Button type="button" variant="ghost" onClick={() => void persistStep(nextStepKey(step), step)} disabled={saving || uploadingLeads} className="hidden text-muted-foreground hover:bg-accent hover:text-accent-foreground sm:inline-flex">Skip for now</Button>}
              {step !== LAST_STEP ? (
                <Button type="button" onClick={() => void continueStep()} disabled={saving} className="min-w-[150px] bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary-hover">
                  {saving ? "Saving…" : "Continue"}<ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              ) : (
                <Button type="button" onClick={() => void finishSetup()} disabled={saving} className="min-w-[190px] bg-primary font-semibold text-primary-foreground shadow-sm hover:bg-primary-hover">
                  {saving ? "Creating…" : "Create agent"}<ArrowRight className="ml-2 h-4 w-4" />
                </Button>
              )}
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}

function renderStepHeading(step: number) {
  const headings: Record<number, { title: string; subtitle: string }> = {
    1: { title: "Tell us about your business", subtitle: "Add the name, website and local settings for this workspace." },
    2: { title: "What kind of business?", subtitle: "Pick the closest fit. Everything after this is set up around it." },
    3: { title: "What should the AI learn?", subtitle: "Add a few questions and details to shape the caller’s conversations." },
    4: { title: "Map your lead funnel", subtitle: "Set the stages and details your team wants to track." },
    5: { title: "Channels and your first campaign", subtitle: "Pick how you reach leads — calls, WhatsApp, email, SMS, Facebook, Instagram or LinkedIn — and plan a draft campaign." },
    6: { title: "Share a sample call flow", subtitle: "Write the opening, customer paths and next step your AI caller should follow." },
    7: { title: "Upload leads and your call script", subtitle: "Add a contact list for your campaign, and the script your agent should follow. Uploading never starts calls." },
    8: { title: "Review the terms", subtitle: "Confirm that you have permission to contact the leads you upload." },
    9: { title: "Go live", subtitle: "Review your setup and create your first agent. You’ll review it before any calls can start." },
  };
  const heading = headings[step];
  return <><h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{heading.title}</h1><p className="mt-2 text-base leading-7 text-muted-foreground sm:text-lg">{heading.subtitle}</p></>;
}

function Field({ label, htmlFor, hint, children }: { label: ReactNode; htmlFor: string; hint?: string; children: ReactNode }) {
  return <div className="space-y-2"><Label htmlFor={htmlFor} className="text-sm font-medium text-foreground">{label}</Label>{children}{hint && <p className="text-sm leading-5 text-muted-foreground">{hint}</p>}</div>;
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1 px-4 py-3 sm:grid-cols-[150px_1fr] sm:gap-4 sm:px-5"><span className="text-sm font-medium text-muted-foreground">{label}</span><span className="break-words text-sm leading-6 text-foreground">{value}</span></div>;
}
