import type { DocumentResponseSchema } from "@/client/types.gen";
import { request } from "@/lib/businessApi";

export interface FAQ {
    question: string;
    answer: string;
}

export interface KnowledgeBase {
    uuid: string;
    name: string;
    description: string;
    status: "empty" | "processing" | "ready" | "failed";
    documents: number;
    web_pages: number;
    faq_entries: number;
    processing: number;
    failed: number;
    size_bytes: number;
    total_tokens: number;
    created_at: string | null;
    updated_at: string | null;
}

export interface KnowledgeBaseDetail extends KnowledgeBase {
    faqs: FAQ[];
    faq_document_uuid: string | null;
    sources: DocumentResponseSchema[];
}

export interface KnowledgeBaseTestResult {
    filename: string;
    text: string;
    score: number;
}

const BASE = "/api/v1/knowledge-base/bases";

export const knowledgeBaseApi = {
    list: () => request<{ knowledge_bases: KnowledgeBase[]; storage_bytes: number }>("get", BASE, "Could not load knowledge bases."),
    get: (uuid: string) => request<KnowledgeBaseDetail>("get", `${BASE}/${uuid}`, "Could not load the knowledge base."),
    create: (body: { name: string; description?: string; faqs?: FAQ[] }) =>
        request<KnowledgeBaseDetail>("post", BASE, "Could not create the knowledge base.", { body }),
    update: (uuid: string, body: { name?: string; description?: string; faqs?: FAQ[] }) =>
        request<KnowledgeBaseDetail>("patch", `${BASE}/${uuid}`, "Could not save the knowledge base.", { body }),
    remove: (uuid: string) => request<void>("delete", `${BASE}/${uuid}`, "Could not delete the knowledge base."),
    addWebsite: (uuid: string, url: string, scope: "page" | "site") =>
        request<KnowledgeBaseDetail>("post", `${BASE}/${uuid}/websites`, "Could not add that website.", { body: { url, scope } }),
    test: (uuid: string, query: string) =>
        request<{ query: string; results: KnowledgeBaseTestResult[] }>("post", `${BASE}/${uuid}/test`, "Could not search the knowledge base.", { body: { query } }),
};

export function sourcesLabel(kb: Pick<KnowledgeBase, "documents" | "web_pages" | "faq_entries">): string {
    const parts = [
        kb.documents && `${kb.documents} ${kb.documents === 1 ? "document" : "documents"}`,
        kb.web_pages && `${kb.web_pages} ${kb.web_pages === 1 ? "web page" : "web pages"}`,
        kb.faq_entries && `${kb.faq_entries} ${kb.faq_entries === 1 ? "FAQ" : "FAQs"}`,
    ].filter(Boolean);
    return parts.length ? parts.join(" · ") : "Empty (0)";
}

export function formatBytes(bytes: number): string {
    if (!bytes) return "0 KB";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0))} ${units[i]}`;
}

/** Parse "question,answer" CSV rows (header optional, quotes supported). */
export function parseFaqCsv(text: string): FAQ[] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
            else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"' && field === "") quoted = true;
        else if (ch === ",") { row.push(field); field = ""; }
        else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i += 1;
            row.push(field); rows.push(row); row = []; field = "";
        } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    const cleaned = rows.map((r) => r.map((c) => c.trim())).filter((r) => r[0] || r[1]);
    if (cleaned.length && /^q(uestion)?$/i.test(cleaned[0][0]) && /^a(nswer)?$/i.test(cleaned[0][1] ?? "")) cleaned.shift();
    return cleaned.filter((r) => r[0] && r[1]).map(([question, answer]) => ({ question, answer }));
}
