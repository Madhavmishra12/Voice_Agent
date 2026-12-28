"use client";

import { ArrowLeft, FileSpreadsheet, FileText, FlaskConical, Globe, HardDrive, HelpCircle, Loader2, Plus, Save, Sparkles, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { type ChangeEvent, type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { KnowledgeBaseTestDialog } from "@/components/knowledge-base/KnowledgeBaseTestDialog";
import { StatTiles } from "@/components/list-page/ListPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { type FAQ, formatBytes, knowledgeBaseApi, type KnowledgeBaseDetail, parseFaqCsv } from "@/lib/knowledgeBaseApi";

import DocumentList from "../DocumentList";
import DocumentUpload from "../DocumentUpload";

const blankFaq = (): FAQ => ({ question: "", answer: "" });
const sameFaqs = (a: FAQ[], b: FAQ[]) => JSON.stringify(a) === JSON.stringify(b);
const filledFaqs = (faqs: FAQ[]) => faqs.filter((f) => f.question.trim() || f.answer.trim());

function Section({ icon: Icon, title, description, children }: {
    icon: typeof FileText;
    title: string;
    description: string;
    children: ReactNode;
}) {
    return (
        <section className="rounded-2xl border border-border bg-card p-5">
            <div className="mb-4 flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-raised text-primary"><Icon className="h-4 w-4" /></span>
                <div>
                    <h2 className="font-semibold text-foreground">{title}</h2>
                    <p className="text-sm text-muted-foreground">{description}</p>
                </div>
            </div>
            {children}
        </section>
    );
}

export default function KnowledgeBaseDetailPage() {
    const { knowledgeBaseUuid } = useParams<{ knowledgeBaseUuid: string }>();
    const router = useRouter();
    const { user, loading, redirectToLogin } = useAuth();
    const [kb, setKb] = useState<KnowledgeBaseDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [faqs, setFaqs] = useState<FAQ[]>([blankFaq()]);
    const [saving, setSaving] = useState(false);
    const [url, setUrl] = useState("");
    const [scope, setScope] = useState<"page" | "site">("page");
    const [crawling, setCrawling] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);
    const [testing, setTesting] = useState(false);
    const [csvName, setCsvName] = useState<string | null>(null);
    const csvRef = useRef<HTMLInputElement>(null);
    const hasFetched = useRef(false);

    useEffect(() => {
        if (!loading && !user) redirectToLogin();
    }, [loading, user, redirectToLogin]);

    const applyDetail = useCallback((detail: KnowledgeBaseDetail, resetForm: boolean) => {
        setKb(detail);
        if (resetForm) {
            setName(detail.name);
            setDescription(detail.description);
            setFaqs(detail.faqs.length ? detail.faqs : [blankFaq()]);
        }
    }, []);

    const load = useCallback(async (resetForm = false) => {
        try {
            applyDetail(await knowledgeBaseApi.get(knowledgeBaseUuid), resetForm);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load the knowledge base.");
        }
    }, [applyDetail, knowledgeBaseUuid]);

    useEffect(() => {
        if (loading || !user || hasFetched.current) return;
        hasFetched.current = true;
        void load(true);
    }, [loading, user, load]);

    const dirty = kb !== null && (
        name.trim() !== kb.name || description.trim() !== kb.description || !sameFaqs(filledFaqs(faqs), kb.faqs)
    );

    const save = async () => {
        if (!kb || !name.trim()) return;
        const entries = filledFaqs(faqs).map((f) => ({ question: f.question.trim(), answer: f.answer.trim() }));
        if (entries.some((f) => !f.question || !f.answer)) {
            toast.error("Every FAQ needs both a question and an answer.");
            return;
        }
        setSaving(true);
        try {
            applyDetail(await knowledgeBaseApi.update(kb.uuid, { name: name.trim(), description: description.trim(), faqs: entries }), true);
            setRefreshKey((k) => k + 1);
            toast.success("Changes saved");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not save the knowledge base.");
        } finally {
            setSaving(false);
        }
    };

    const addUrl = async (event: FormEvent) => {
        event.preventDefault();
        if (!kb || !url.trim()) return;
        setCrawling(true);
        try {
            const before = kb.web_pages;
            const detail = await knowledgeBaseApi.addWebsite(kb.uuid, url.trim(), scope);
            applyDetail(detail, false);
            const added = detail.web_pages - before;
            toast.success(`Added ${added} ${added === 1 ? "page" : "pages"}. They are being processed.`);
            setUrl("");
            setRefreshKey((k) => k + 1);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not add that website.");
        } finally {
            setCrawling(false);
        }
    };

    const importCsv = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const rows = parseFaqCsv(await file.text());
        setCsvName(file.name);
        if (!rows.length) {
            toast.error("No question,answer rows were found in that file.");
            return;
        }
        setFaqs((current) => [...filledFaqs(current), ...rows]);
        toast.success(`Added ${rows.length} FAQs from ${file.name}. Save Changes to keep them.`);
    };

    const updateFaq = (index: number, patch: Partial<FAQ>) =>
        setFaqs((current) => current.map((f, i) => (i === index ? { ...f, ...patch } : f)));

    if (loading || !user || (!kb && !error)) {
        return <div className="mx-auto w-full max-w-6xl space-y-4 p-6"><Skeleton className="h-12 w-72" /><Skeleton className="h-28 w-full" /><Skeleton className="h-64 w-full" /></div>;
    }

    if (error || !kb) {
        return (
            <div className="mx-auto w-full max-w-6xl space-y-4 p-6">
                <Link href="/files" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Knowledge Base</Link>
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-4 text-destructive">{error ?? "Knowledge base not found."}</div>
            </div>
        );
    }

    return (
        <div className="mx-auto w-full max-w-6xl space-y-5 p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                    <Button variant="outline" size="icon" aria-label="Back to knowledge bases" className="mt-1 h-9 w-9 shrink-0 rounded-xl" onClick={() => router.push("/files")}>
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div className="min-w-0">
                        <h1 className="truncate text-3xl font-bold">{kb.name}</h1>
                        <p className="text-muted-foreground">{kb.description || "Add documents, website pages and FAQs your agents should know."}</p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    {dirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
                    <Button variant="outline" className="rounded-xl" onClick={() => setTesting(true)}>
                        <FlaskConical className="mr-2 h-4 w-4" /> Test
                    </Button>
                    <Button className="rounded-xl" onClick={() => void save()} disabled={saving || !dirty || !name.trim()}>
                        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save Changes
                    </Button>
                </div>
            </div>

            <StatTiles items={[
                { label: "Documents", value: `${kb.documents} ${kb.documents === 1 ? "file" : "files"}`, icon: FileText },
                { label: "Web pages", value: `${kb.web_pages} ${kb.web_pages === 1 ? "page" : "pages"}`, icon: Globe },
                { label: "FAQ entries", value: `${kb.faq_entries} ${kb.faq_entries === 1 ? "item" : "items"}`, icon: HelpCircle },
                { label: "Total tokens", value: `~${kb.total_tokens.toLocaleString()}`, icon: Sparkles },
                { label: "Storage", value: formatBytes(kb.size_bytes), icon: HardDrive },
            ]} />

            <Section icon={Sparkles} title="Details" description="Agents and teammates see this name when choosing a knowledge base.">
                <div className="grid gap-4 md:grid-cols-[1fr_2fr]">
                    <div className="space-y-2">
                        <Label htmlFor="kb-name">Name</Label>
                        <Input id="kb-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="kb-description">Description</Label>
                        <Input id="kb-description" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} placeholder="What does this knowledge base cover?" />
                    </div>
                </div>
            </Section>

            <div className="grid gap-5 lg:grid-cols-2">
                <Section icon={Upload} title="Upload Documents" description="PDF, DOCX, TXT, CSV, JSON or Markdown, up to 5 MB each.">
                    <DocumentUpload knowledgeBaseUuid={kb.uuid} onUploadSuccess={() => { setRefreshKey((k) => k + 1); void load(); }} />
                </Section>

                <Section icon={Globe} title="Website URLs to Crawl" description="We read the page text and keep a copy here. Re-add a URL after the site changes.">
                    <form onSubmit={addUrl} className="space-y-3">
                        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/pricing" aria-label="Website URL" disabled={crawling} />
                        <div className="flex gap-2">
                            <Select value={scope} onValueChange={(v) => setScope(v as "page" | "site")} disabled={crawling}>
                                <SelectTrigger className="w-full" aria-label="Pages to crawl"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="page">This page only</SelectItem>
                                    <SelectItem value="site">All pages (up to 15)</SelectItem>
                                </SelectContent>
                            </Select>
                            <Button type="submit" disabled={crawling || !url.trim()} className="shrink-0">
                                {crawling ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                                {crawling ? "Reading…" : "Add URL"}
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">Only public pages can be read. Pages behind a login are skipped.</p>
                    </form>
                </Section>
            </div>

            <Section icon={HelpCircle} title="Frequently Asked Questions" description="Add questions and answers your AI assistant should know.">
                <Tabs defaultValue="manual">
                    <TabsList>
                        <TabsTrigger value="manual">Manual Entry</TabsTrigger>
                        <TabsTrigger value="csv">CSV Upload</TabsTrigger>
                    </TabsList>
                    <TabsContent value="manual" className="mt-4 space-y-3">
                        {faqs.map((faq, index) => (
                            <div key={index} className="rounded-xl border border-border bg-background/40 p-4">
                                <div className="mb-3 flex items-center justify-between">
                                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">FAQ #{index + 1}</span>
                                    <Button variant="ghost" size="icon" aria-label={`Remove FAQ ${index + 1}`} className="h-8 w-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                        onClick={() => setFaqs((current) => current.length === 1 ? [blankFaq()] : current.filter((_, i) => i !== index))}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                                <div className="space-y-3">
                                    <div className="space-y-1.5">
                                        <Label htmlFor={`faq-q-${index}`}>Question</Label>
                                        <Input id={`faq-q-${index}`} value={faq.question} maxLength={500} onChange={(e) => updateFaq(index, { question: e.target.value })} placeholder="e.g. What are your opening hours?" />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor={`faq-a-${index}`}>Answer</Label>
                                        <Textarea id={`faq-a-${index}`} value={faq.answer} maxLength={4000} rows={3} onChange={(e) => updateFaq(index, { answer: e.target.value })} placeholder="The answer your agent should give" />
                                    </div>
                                </div>
                            </div>
                        ))}
                        <Button variant="outline" className="w-full rounded-xl border-dashed" onClick={() => setFaqs((current) => [...current, blankFaq()])}>
                            <Plus className="mr-2 h-4 w-4" /> Add Another FAQ
                        </Button>
                    </TabsContent>
                    <TabsContent value="csv" className="mt-4">
                        <div className="rounded-xl border border-dashed border-border p-6 text-center">
                            <FileSpreadsheet className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                            <p className="font-medium">Import FAQs from a CSV file</p>
                            <p className="mb-4 text-sm text-muted-foreground">Two columns: question, answer. A header row is optional.</p>
                            <input ref={csvRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void importCsv(e)} />
                            <Button variant="outline" onClick={() => csvRef.current?.click()}><Upload className="mr-2 h-4 w-4" /> Choose CSV</Button>
                            {csvName && <p className="mt-3 text-sm text-muted-foreground">Last imported: {csvName}</p>}
                        </div>
                    </TabsContent>
                </Tabs>
            </Section>

            <Section icon={FileText} title="Sources" description="Everything in this knowledge base. Click a text source to edit it.">
                <DocumentList
                    knowledgeBaseUuid={kb.uuid}
                    hiddenUuids={kb.faq_document_uuid ? [kb.faq_document_uuid] : []}
                    refreshTrigger={refreshKey}
                    compact
                    onLoaded={() => void load()}
                />
            </Section>

            <KnowledgeBaseTestDialog knowledgeBase={testing ? kb : null} onClose={() => setTesting(false)} />
        </div>
    );
}
