import { client } from "@/client/client.gen";
import { detailFromError } from "@/lib/apiError";

/** Thin typed wrappers for the products, sales, dialer and automation APIs. */

type Method = "get" | "post" | "put" | "patch" | "delete";

export async function request<T>(method: Method, url: string, fallback: string, options: { body?: unknown; query?: Record<string, unknown> } = {}): Promise<T> {
    const response = await client[method]<{ 200: T; 201: T; 204: T }, { 400: unknown; 404: unknown; 409: unknown; 422: unknown }>({
        url,
        ...(options.query ? { query: options.query } : {}),
        ...(options.body !== undefined ? { body: options.body, headers: { "Content-Type": "application/json" } } : {}),
    });
    if (response.error) throw new Error(detailFromError(response.error, fallback));
    return response.data as T;
}

// ---- Products -------------------------------------------------------------
export interface Product {
    id: number;
    name: string;
    sku: string | null;
    description: string;
    unit_price: number;
    currency: string;
    tax_rate: number;
    unit: string;
    is_active: boolean;
    created_at: string | null;
}
export type ProductInput = Omit<Product, "id" | "created_at">;

export const productsApi = {
    list: (query: { search?: string; active_only?: boolean } = {}) => request<Product[]>("get", "/api/v1/products", "Could not load products.", { query }),
    create: (body: ProductInput) => request<Product>("post", "/api/v1/products", "Could not save the product.", { body }),
    update: (id: number, body: Partial<ProductInput>) => request<Product>("patch", `/api/v1/products/${id}`, "Could not save the product.", { body }),
    remove: (id: number) => request<void>("delete", `/api/v1/products/${id}`, "Could not delete the product."),
};

// ---- Quotes & invoices ----------------------------------------------------
export type DocumentKind = "quote" | "invoice";
export interface LineItem {
    product_id: number | null;
    description: string;
    quantity: number;
    unit_price: number;
    tax_rate: number;
    amount?: number;
}
export interface SalesDocument {
    id: number;
    kind: DocumentKind;
    number: string;
    status: string;
    contact_id: number | null;
    customer_name: string;
    customer_email: string | null;
    customer_phone: string | null;
    customer_address: string;
    currency: string;
    items: LineItem[];
    subtotal: number;
    discount: number;
    tax_total: number;
    total: number;
    amount_paid: number;
    issue_date: string | null;
    due_date: string | null;
    notes: string;
    terms: string;
    source_document_id: number | null;
    created_at: string | null;
}
export interface DocumentInput {
    kind: DocumentKind;
    contact_id: number | null;
    customer_name: string;
    customer_email: string | null;
    customer_phone: string | null;
    customer_address: string;
    currency: string;
    items: LineItem[];
    discount: number;
    issue_date: string | null;
    due_date: string | null;
    notes: string;
    terms: string;
    status?: string;
}

export const QUOTE_STATUSES = ["draft", "sent", "accepted", "rejected", "expired"];
export const INVOICE_STATUSES = ["draft", "sent", "partially_paid", "paid", "overdue", "void"];

export const salesApi = {
    list: (query: { kind?: DocumentKind; status?: string; search?: string } = {}) => request<SalesDocument[]>("get", "/api/v1/sales/documents", "Could not load documents.", { query }),
    get: (id: number) => request<SalesDocument>("get", `/api/v1/sales/documents/${id}`, "Could not load the document."),
    create: (body: DocumentInput) => request<SalesDocument>("post", "/api/v1/sales/documents", "Could not save the document.", { body }),
    update: (id: number, body: Partial<DocumentInput>) => request<SalesDocument>("patch", `/api/v1/sales/documents/${id}`, "Could not save the document.", { body }),
    pay: (id: number, amount: number) => request<SalesDocument>("post", `/api/v1/sales/documents/${id}/payments`, "Could not record the payment.", { body: { amount } }),
    convert: (id: number) => request<SalesDocument>("post", `/api/v1/sales/documents/${id}/convert`, "Could not convert the quote."),
    remove: (id: number) => request<void>("delete", `/api/v1/sales/documents/${id}`, "Could not delete the document."),
};

// ---- Dialer -----------------------------------------------------------------
export interface DialerOptions {
    agents: { id: number; name: string }[];
    telephony_configurations: {
        id: number;
        name: string;
        provider: string;
        is_default: boolean;
        phone_numbers: { id: number; address: string; label: string | null }[];
    }[];
}
export interface DialerCall {
    run_id: number;
    workflow_id: number;
    agent_name: string;
    created_at: string;
    direction: "inbound" | "outbound";
    phone: string | null;
    customer_name: string | null;
    source: string;
    disposition: string | null;
    duration_seconds: number | null;
    outcome: "connected" | "missed" | "failed" | "not_connected";
}

export const dialerApi = {
    options: () => request<DialerOptions>("get", "/api/v1/dialer/options", "Could not load dialer settings."),
    history: (limit = 25) => request<{ calls: DialerCall[] }>("get", "/api/v1/dialer/history", "Could not load call history.", { query: { limit } }),
    call: (body: { workflow_id: number; phone_number: string; contact_id?: number | null; telephony_configuration_id?: number | null; from_phone_number_id?: number | null }) =>
        request<{ workflow_run_id: number; workflow_id: number; workflow_run_name: string }>("post", "/api/v1/dialer/call", "Could not start the call.", { body }),
};

// ---- Agentic AI automations -------------------------------------------------
export type TriggerId = "call_completed" | "lead_created" | "lead_stage_changed" | "document_status_changed";
export type StepType = "wait" | "ai_decision" | "update_lead_stage" | "create_lead" | "create_task" | "add_note" | "start_ai_call" | "send_webhook";
export interface AutomationStep {
    type: StepType;
    [key: string]: unknown;
}
export interface Automation {
    id: number;
    name: string;
    description: string;
    trigger: TriggerId;
    conditions: Record<string, unknown>;
    steps: AutomationStep[];
    is_active: boolean;
    run_count: number;
    last_run_at: string | null;
    created_at: string | null;
    updated_at?: string | null;
}
export type AutomationInput = Pick<Automation, "name" | "description" | "trigger" | "conditions" | "steps" | "is_active">;
export interface AutomationRun {
    id: number;
    automation_id: number;
    event: Record<string, unknown>;
    status: "running" | "waiting" | "completed" | "failed" | "stopped";
    next_step: number;
    log: { step: number; type: string; at: string; result?: string; error?: string }[];
    error: string | null;
    created_at: string | null;
    finished_at: string | null;
}

export const automationsApi = {
    list: () => request<Automation[]>("get", "/api/v1/automations", "Could not load automations."),
    summary: () => request<{ total_runs: number; leads_reached: number; running_now: number }>("get", "/api/v1/automations/summary", "Could not load automation totals."),
    create: (body: AutomationInput) => request<Automation>("post", "/api/v1/automations", "Could not save the automation.", { body }),
    update: (id: number, body: Partial<AutomationInput>) => request<Automation>("patch", `/api/v1/automations/${id}`, "Could not save the automation.", { body }),
    remove: (id: number) => request<void>("delete", `/api/v1/automations/${id}`, "Could not delete the automation."),
    runs: (automationId?: number) => request<AutomationRun[]>("get", "/api/v1/automations/runs", "Could not load runs.", { query: automationId ? { automation_id: automationId } : {} }),
    test: (id: number, body: { contact_id?: number; workflow_run_id?: number }) => request<AutomationRun>("post", `/api/v1/automations/${id}/test`, "Could not start a test run.", { body }),
};

export function formatMoney(value: number, currency: string) {
    try {
        return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(value || 0);
    } catch {
        return `${currency} ${(value || 0).toFixed(2)}`;
    }
}
