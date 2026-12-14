import { client } from "@/client/client.gen";
import { detailFromError } from "@/lib/apiError";

export type CRMContact = {
  id: number;
  owner_user_id: number | null;
  owner_email: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  stage: string;
  source: string;
  notes: string;
  call_count: number;
  last_call_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CRMContactList = {
  contacts: CRMContact[];
  total: number;
  stages: string[];
  stage_counts: Record<string, number>;
  stage_colors: Record<string, string>;
};

export type TaskStatus = "open" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high";

export type CRMTask = {
  id: number;
  contact_id: number | null;
  contact_name: string | null;
  created_by_user_id: number | null;
  assignee_user_id: number | null;
  assignee_email: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type CRMMember = { id: number; email: string | null };

export type ContactInput = {
  name: string;
  phone: string;
  email: string;
  company: string;
  stage: string;
  notes: string;
};

export type TaskInput = {
  title: string;
  description: string;
  contact_id: number | null;
  assignee_user_id: number | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_at: string | null;
};

export const DEFAULT_STAGES = ["New", "Contacted", "Qualified", "Won", "Lost"];
export const FALLBACK_STAGE_COLORS = ["#3b82f6", "#8b5cf6", "#f59e0b", "#f97316", "#06b6d4", "#ec4899", "#6366f1", "#10b981", "#ef4444"];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { open: "To do", in_progress: "In progress", done: "Done" };
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = { low: "Low", medium: "Medium", high: "High" };

export function stageColor(list: Pick<CRMContactList, "stages" | "stage_colors">, stage: string): string {
  const configured = list.stage_colors?.[stage];
  if (configured) return configured;
  const index = Math.max(0, list.stages.indexOf(stage));
  return FALLBACK_STAGE_COLORS[index % FALLBACK_STAGE_COLORS.length];
}

type TokenGetter = () => Promise<string>;

async function call<T>(getToken: TokenGetter, method: "get" | "post" | "patch" | "delete", url: string, fallback: string, options: { body?: unknown; query?: Record<string, unknown> } = {}): Promise<T> {
  const token = await getToken();
  const response = await client[method]<{ 200: T; 201: T; 204: T }>({
    url,
    headers: { Authorization: `Bearer ${token}` },
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.query ? { query: options.query } : {}),
  });
  if (response.error) throw new Error(detailFromError(response.error, fallback));
  return response.data as T;
}

/** Drop empty values so the API only receives filters that are set. */
function compact(query: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}

export const crmApi = {
  listContacts: (getToken: TokenGetter, query: { search?: string; stage?: string; created_from?: string; created_to?: string; limit?: number }) =>
    call<CRMContactList>(getToken, "get", "/api/v1/crm/contacts", "Could not load leads.", { query: compact(query) }),
  createContact: (getToken: TokenGetter, body: Partial<ContactInput>) =>
    call<CRMContact>(getToken, "post", "/api/v1/crm/contacts", "Could not create this lead.", { body }),
  updateContact: (getToken: TokenGetter, id: number, body: Partial<ContactInput>) =>
    call<CRMContact>(getToken, "patch", `/api/v1/crm/contacts/${id}`, "Could not update this lead.", { body }),
  deleteContact: (getToken: TokenGetter, id: number) =>
    call<void>(getToken, "delete", `/api/v1/crm/contacts/${id}`, "Could not delete this lead."),
  listTasks: (getToken: TokenGetter, query: { contact_id?: number; status?: string; priority?: string; assignee_user_id?: number; due_from?: string; due_to?: string }) =>
    call<CRMTask[]>(getToken, "get", "/api/v1/crm/tasks", "Could not load tasks.", { query: compact(query) }),
  createTask: (getToken: TokenGetter, body: TaskInput) =>
    call<CRMTask>(getToken, "post", "/api/v1/crm/tasks", "Could not create this task.", { body }),
  updateTask: (getToken: TokenGetter, id: number, body: Partial<TaskInput>) =>
    call<CRMTask>(getToken, "patch", `/api/v1/crm/tasks/${id}`, "Could not update this task.", { body }),
  deleteTask: (getToken: TokenGetter, id: number) =>
    call<void>(getToken, "delete", `/api/v1/crm/tasks/${id}`, "Could not delete this task."),
  listMembers: (getToken: TokenGetter) =>
    call<CRMMember[]>(getToken, "get", "/api/v1/crm/members", "Could not load team members."),
};

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Date-range presets used by the "Created date" filter. */
export const DATE_PRESETS = [
  { id: "all", label: "Any time" },
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
] as const;
export type DatePreset = (typeof DATE_PRESETS)[number]["id"];

export function presetRange(preset: DatePreset): { from?: string } {
  if (preset === "all") return {};
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = preset === "today" ? 0 : Number.parseInt(preset, 10) - 1;
  start.setDate(start.getDate() - days);
  return { from: start.toISOString() };
}
