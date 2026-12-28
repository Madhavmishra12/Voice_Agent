"use client";

import { BookOpen, CheckCircle2, FileText, FlaskConical, FolderOpen, Globe, HardDrive, HelpCircle, Loader2, Plus, RefreshCw, Trash2, XCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { listDocumentsApiV1KnowledgeBaseDocumentsGet } from "@/client/sdk.gen";
import { KnowledgeBaseTestDialog } from "@/components/knowledge-base/KnowledgeBaseTestDialog";
import { PageLayout } from "@/components/layout/PageLayout";
import { ListEmpty, ListTable, ListToolbar, StatTiles, StatusPill } from "@/components/list-page/ListPage";
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/dateTime";
import { formatBytes, type KnowledgeBase, knowledgeBaseApi, sourcesLabel } from "@/lib/knowledgeBaseApi";

type Tab = "all" | "ready" | "processing" | "empty";
type Sort = "recent" | "name" | "size";
const COLUMNS = "minmax(260px,2.4fr) minmax(200px,1.4fr) 130px 170px 250px";

const STATUS: Record<KnowledgeBase["status"], { label: string; tone: "live" | "paused" | "draft" | "error" | "muted" }> = {
    ready: { label: "Processed", tone: "live" },
    processing: { label: "Processing", tone: "paused" },
    empty: { label: "Empty", tone: "muted" },
    failed: { label: "Failed", tone: "error" },
};

export default function KnowledgeBasesPage() {
    const { user, redirectToLogin, loading } = useAuth();
    const router = useRouter();
    const timezone = useOrganizationTimezone();
    const focusDocument = useSearchParams().get("document");
    const [bases, setBases] = useState<KnowledgeBase[]>([]);
    const [storage, setStorage] = useState(0);
    const [fetching, setFetching] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [tab, setTab] = useState<Tab>("all");
    const [sort, setSort] = useState<Sort>("recent");
    const [createOpen, setCreateOpen] = useState(false);
    const [testing, setTesting] = useState<KnowledgeBase | null>(null);
    const [deleting, setDeleting] = useState<KnowledgeBase | null>(null);
    const hasFetched = useRef(false);

    useEffect(() => {
        if (!loading && !user) redirectToLogin();
    }, [loading, user, redirectToLogin]);

    const load = useCallback(async () => {
        setFetching(true);
        try {
            const data = await knowledgeBaseApi.list();
            setBases(data.knowledge_bases);
            setStorage(data.storage_bytes);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not load knowledge bases.");
        } finally {
            setFetching(false);
        }
    }, []);

    useEffect(() => {
        if (loading || !user || hasFetched.current) return;
        hasFetched.current = true;
        void load();
    }, [loading, user, load]);

    // Older links point at `/files?document=<uuid>`: open that document's knowledge base.
    useEffect(() => {
        if (loading || !user || !focusDocument) return;
        void (async () => {
            const response = await listDocumentsApiV1KnowledgeBaseDocumentsGet({ query: { limit: 100, offset: 0 } });
            const doc = response.data?.documents.find((d) => d.document_uuid === focusDocument);
            if (doc?.knowledge_base_uuid) router.replace(`/files/${doc.knowledge_base_uuid}?document=${doc.document_uuid}`);
        })();
    }, [loading, user, focusDocument, router]);

    // Keep counts fresh while anything is still processing.
    useEffect(() => {
        if (!bases.some((b) => b.status === "processing")) return;
        const timer = setInterval(() => void load(), 5000);
        return () => clearInterval(timer);
    }, [bases, load]);

    const counts = useMemo(() => {
        const c = { ready: 0, processing: 0, empty: 0 };
        for (const kb of bases) if (kb.status in c) c[kb.status as keyof typeof c] += 1;
        return c;
    }, [bases]);

    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return bases
            .filter((kb) => (tab === "all" || kb.status === tab) && (`${kb.name} ${kb.description}`).toLowerCase().includes(q))
            .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name)
                : sort === "size" ? b.size_bytes - a.size_bytes
                    : new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime());
    }, [bases, search, tab, sort]);

    const totals = bases.reduce((t, kb) => ({
        documents: t.documents + kb.documents, pages: t.pages + kb.web_pages, faqs: t.faqs + kb.faq_entries,
    }), { documents: 0, pages: 0, faqs: 0 });

    const remove = async () => {
        if (!deleting) return;
        try {
            await knowledgeBaseApi.remove(deleting.uuid);
            toast.success(`Deleted "${deleting.name}"`);
            setDeleting(null);
            void load();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete the knowledge base.");
        }
    };

    if (loading || !user) {
        return <PageLayout title="Knowledge Base"><Skeleton className="h-64 w-full" /></PageLayout>;
    }

    return (
        <PageLayout title="Knowledge Base" description="Group documents, website pages and FAQs into knowledge bases your AI agents use to answer callers.">
            <div className="space-y-5">
                <ListToolbar
                    search={search}
                    onSearch={setSearch}
                    placeholder="Search knowledge bases..."
                    tabs={[
                        { key: "all", label: "All", count: bases.length },
                        { key: "ready", label: "Processed", count: counts.ready },
                        { key: "processing", label: "Processing", count: counts.processing },
                        { key: "empty", label: "Empty", count: counts.empty },
                    ]}
                    tab={tab}
                    onTab={setTab}
                    sorts={[{ key: "recent", label: "Most recent" }, { key: "name", label: "Name A–Z" }, { key: "size", label: "Largest first" }]}
                    sort={sort}
                    onSort={setSort}
                    actions={<>
                        <Button variant="outline" size="icon" aria-label="Sync knowledge bases" title="Sync" className="h-10 w-10 rounded-xl border-border" onClick={() => void load()} disabled={fetching}>
                            <RefreshCw className={`h-4 w-4 ${fetching ? "animate-spin" : ""}`} />
                        </Button>
                        <Button className="h-10 rounded-xl" onClick={() => setCreateOpen(true)}>
                            <Plus className="mr-2 h-4 w-4" /> New Knowledge Base
                        </Button>
                    </>}
                />

                <StatTiles items={[
                    { label: "Knowledge bases", value: bases.length, icon: BookOpen },
                    { label: "Documents", value: totals.documents, icon: FileText },
                    { label: "Web pages", value: totals.pages, icon: Globe },
                    { label: "FAQ entries", value: totals.faqs, icon: HelpCircle },
                    { label: "Knowledge space", value: formatBytes(storage), icon: HardDrive },
                ]} />

                {error ? (
                    <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-4 text-destructive">{error}</div>
                ) : (
                    <ListTable
                        columns={COLUMNS}
                        headers={[{ label: "Name" }, { label: "Sources" }, { label: "Status" }, { label: "Created" }, { label: "Actions", align: "right" }]}
                        empty={fetching && bases.length === 0 ? (
                            <div className="space-y-3 p-4">{[1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
                        ) : rows.length === 0 ? (
                            <ListEmpty
                                icon={bases.length === 0 ? BookOpen : XCircle}
                                title={bases.length === 0 ? "No knowledge bases yet" : "No knowledge bases match your search"}
                                text={bases.length === 0 ? "Create one, then add documents, website pages and FAQs your agents should know." : "Try another tab or clear the search."}
                                action={bases.length === 0 ? <Button onClick={() => setCreateOpen(true)}><Plus className="mr-2 h-4 w-4" /> New Knowledge Base</Button> : undefined}
                            />
                        ) : undefined}
                    >
                        {rows.map((kb) => (
                            <div
                                key={kb.uuid}
                                role="button"
                                tabIndex={0}
                                aria-label={`Open ${kb.name}`}
                                onClick={() => router.push(`/files/${kb.uuid}`)}
                                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); router.push(`/files/${kb.uuid}`); } }}
                                className="grid cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                                style={{ gridTemplateColumns: COLUMNS }}
                            >
                                <div className="flex min-w-0 items-center gap-3">
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-raised text-primary"><BookOpen className="h-4 w-4" /></span>
                                    <div className="min-w-0">
                                        <p className="truncate font-medium text-foreground">{kb.name}</p>
                                        <p className="truncate text-xs text-muted-foreground">{kb.description || "No description"}</p>
                                    </div>
                                </div>
                                <span className="truncate text-sm text-secondary-foreground">{sourcesLabel(kb)}</span>
                                <div>
                                    <StatusPill tone={STATUS[kb.status].tone}>
                                        {kb.status === "processing" && <Loader2 className="h-3 w-3 animate-spin" />}
                                        {kb.status === "ready" && <CheckCircle2 className="h-3 w-3" />}
                                        {STATUS[kb.status].label}
                                    </StatusPill>
                                </div>
                                <span className="text-sm text-muted-foreground">{kb.created_at ? formatDateTime(kb.created_at, timezone) : "—"}</span>
                                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                                    <Button variant="outline" size="sm" className="rounded-lg" onClick={() => router.push(`/files/${kb.uuid}`)}>
                                        <FolderOpen className="mr-1.5 h-3.5 w-3.5" /> View Files
                                    </Button>
                                    <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setTesting(kb)}>
                                        <FlaskConical className="mr-1.5 h-3.5 w-3.5" /> Test
                                    </Button>
                                    <Button variant="ghost" size="icon" aria-label={`Delete ${kb.name}`} title="Delete" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => setDeleting(kb)}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </ListTable>
                )}
            </div>

            <CreateKnowledgeBaseDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={(uuid) => router.push(`/files/${uuid}`)} />
            <KnowledgeBaseTestDialog knowledgeBase={testing} onClose={() => setTesting(null)} />

            <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Its documents, web pages and FAQs are removed too, and agents stop using them.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void remove()}>Delete</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </PageLayout>
    );
}

function CreateKnowledgeBaseDialog({ open, onOpenChange, onCreated }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCreated: (uuid: string) => void;
}) {
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        try {
            const kb = await knowledgeBaseApi.create({ name: name.trim(), description: description.trim() });
            toast.success(`Created "${kb.name}"`);
            setName("");
            setDescription("");
            onOpenChange(false);
            onCreated(kb.uuid);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create the knowledge base.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <form onSubmit={submit} className="space-y-4">
                    <DialogHeader>
                        <DialogTitle>New Knowledge Base</DialogTitle>
                        <DialogDescription>Name it after what it covers, e.g. &quot;Admissions FAQ&quot; or &quot;Product catalogue&quot;.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor="kb-name">Name</Label>
                        <Input id="kb-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required autoFocus />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="kb-description">Description</Label>
                        <Textarea id="kb-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} placeholder="What should agents find here?" />
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
                        <Button type="submit" disabled={busy || !name.trim()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Create</Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
