"use client";

import { FlaskConical, Loader2, Search } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { knowledgeBaseApi, type KnowledgeBaseTestResult } from "@/lib/knowledgeBaseApi";

/** Ask a question and see which passages of the knowledge base answer it. */
export function KnowledgeBaseTestDialog({ knowledgeBase, onClose }: {
    knowledgeBase: { uuid: string; name: string } | null;
    onClose: () => void;
}) {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<KnowledgeBaseTestResult[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const close = () => {
        setQuery("");
        setResults(null);
        setError(null);
        onClose();
    };

    const run = async (event: FormEvent) => {
        event.preventDefault();
        if (!knowledgeBase || !query.trim()) return;
        setBusy(true);
        setError(null);
        try {
            const data = await knowledgeBaseApi.test(knowledgeBase.uuid, query.trim());
            setResults(data.results);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not search the knowledge base.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={knowledgeBase !== null} onOpenChange={(open) => { if (!open) close(); }}>
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2"><FlaskConical className="h-5 w-5 text-primary" /> Test knowledge base</DialogTitle>
                    <DialogDescription>Ask a question a caller might ask about {knowledgeBase?.name}. You will see the passages that best match it.</DialogDescription>
                </DialogHeader>
                <form onSubmit={run} className="flex gap-2">
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. What does the course cost?" aria-label="Test question" autoFocus />
                    <Button type="submit" disabled={busy || !query.trim()}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                        Search
                    </Button>
                </form>
                {error && <p className="text-sm text-destructive">{error}</p>}
                {results && (
                    <div className="max-h-[50vh] space-y-3 overflow-y-auto">
                        {results.length === 0 ? (
                            <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                                Nothing in this knowledge base matches that question. Add an FAQ or a document that answers it.
                            </p>
                        ) : results.map((result, index) => (
                            <div key={`${result.filename}-${index}`} className="rounded-xl border border-border bg-card p-4">
                                <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                                    <span className="truncate font-medium text-primary">{result.filename}</span>
                                    <span className="shrink-0 tabular-nums text-muted-foreground">{Math.round(Math.min(result.score, 1) * 100)}% match</span>
                                </div>
                                <p className="whitespace-pre-line text-sm text-secondary-foreground">{result.text}</p>
                            </div>
                        ))}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
