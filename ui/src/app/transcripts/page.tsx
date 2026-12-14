'use client';

// @refresh reset

import {
    ChevronLeft,
    ChevronRight,
    ExternalLink,
    FileText,
    Search,
    X,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { client } from '@/client/client.gen';
import { PageLayout, PageSection } from '@/components/layout/PageLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { detailFromError } from '@/lib/apiError';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/dateTime';

type TranscriptSearchItem = {
    id: number;
    workflow_id: number;
    workflow_name: string | null;
    created_at: string;
    call_type: string | null;
    duration_seconds: number;
    disposition: string | null;
    phone_number: string | null;
    transcript_url: string | null;
    recording_url: string | null;
};

type TranscriptSearchResponse = {
    items: TranscriptSearchItem[];
    total_count: number;
    page: number;
    limit: number;
    total_pages: number;
};

function formatDuration(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    const minutes = Math.floor(total / 60);
    const remainingSeconds = total % 60;
    return minutes ? `${minutes}m ${remainingSeconds}s` : `${remainingSeconds}s`;
}

export default function TranscriptsPage() {
    const { user, loading: authLoading, redirectToLogin, isAuthenticated } = useAuth();
    const [search, setSearch] = useState('');
    const [appliedSearch, setAppliedSearch] = useState('');
    const [page, setPage] = useState(1);
    const [results, setResults] = useState<TranscriptSearchResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    useEffect(() => {
        if (!authLoading && !user) redirectToLogin();
    }, [authLoading, user, redirectToLogin]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setPage(1);
            setAppliedSearch(search.trim());
        }, 300);
        return () => window.clearTimeout(timer);
    }, [search]);

    const fetchTranscripts = useCallback(async () => {
        if (!isAuthenticated) return;

        setLoading(true);
        setError(null);
        try {
            const response = await client.get<
                { 200: TranscriptSearchResponse },
                { 422: unknown }
            >({
                url: '/api/v1/organizations/usage/transcripts',
                query: {
                page,
                limit: 25,
                workflow_name: 'Vidya',
                mode: 'plivo',
                ...(appliedSearch && { search: appliedSearch }),
                },
            });
            if (response.error) {
                throw new Error(detailFromError(response.error, 'Failed to load transcripts'));
            }
            setResults(response.data ?? null);
        } catch (fetchError) {
            setResults(null);
            setError(fetchError instanceof Error ? fetchError.message : 'Failed to load transcripts');
        } finally {
            setLoading(false);
        }
    }, [appliedSearch, isAuthenticated, page]);

    useEffect(() => {
        void fetchTranscripts();
    }, [fetchTranscripts]);

    if (authLoading || (!user && !error)) {
        return (
            <PageLayout title="Transcripts">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-72 w-full" />
            </PageLayout>
        );
    }

    return (
        <PageLayout
            title="Transcripts"
            description="Search and review Vidya's LBS call transcripts and conversation logs."
            actions={(
                <Badge variant="secondary">
                    {results?.total_count ?? 0} Vidya {results?.total_count === 1 ? 'transcript' : 'transcripts'}
                </Badge>
            )}
        >
            <PageSection
                title="Call transcripts"
                description="Search Vidya's transcript text, phone numbers, dispositions, or call IDs."
                toolbar={(
                    <div className="relative max-w-2xl">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search words in a conversation or call details"
                            aria-label="Search transcripts"
                            className="pl-9 pr-10"
                            maxLength={200}
                        />
                        {search && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Clear transcript search"
                                className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                                onClick={() => setSearch('')}
                            >
                                <X className="h-4 w-4" />
                            </Button>
                        )}
                    </div>
                )}
            >
                {error && (
                    <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                        {error}
                    </div>
                )}

                <div className="overflow-x-auto rounded-md border">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Call</TableHead>
                                <TableHead>Agent</TableHead>
                                <TableHead>Direction</TableHead>
                                <TableHead>Phone</TableHead>
                                <TableHead>Disposition</TableHead>
                                <TableHead>Date</TableHead>
                                <TableHead className="text-right">Duration</TableHead>
                                <TableHead className="text-right">Transcript</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {loading ? (
                                Array.from({ length: 5 }).map((_, index) => (
                                    <TableRow key={index}>
                                        {Array.from({ length: 8 }).map((__, cellIndex) => (
                                            <TableCell key={cellIndex}><Skeleton className="h-5 w-full" /></TableCell>
                                        ))}
                                    </TableRow>
                                ))
                            ) : results?.items.length ? (
                                results.items.map((item) => (
                                    <TableRow key={item.id}>
                                        <TableCell className="font-medium">#{item.id}</TableCell>
                                        <TableCell>
                                            <Link
                                                href={`/workflow/${item.workflow_id}/run/${item.id}`}
                                                className="hover:underline"
                                            >
                                                {item.workflow_name || 'Unknown agent'}
                                            </Link>
                                        </TableCell>
                                        <TableCell className="capitalize">{item.call_type || '—'}</TableCell>
                                        <TableCell className="whitespace-nowrap">{item.phone_number || '—'}</TableCell>
                                        <TableCell>
                                            {item.disposition ? <Badge variant="outline">{item.disposition}</Badge> : '—'}
                                        </TableCell>
                                        <TableCell className="whitespace-nowrap">
                                            {formatDateTime(item.created_at, timezone)}
                                        </TableCell>
                                        <TableCell className="text-right whitespace-nowrap">
                                            {formatDuration(item.duration_seconds)}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <Button asChild variant="outline" size="sm">
                                                <Link href={`/workflow/${item.workflow_id}/run/${item.id}`}>
                                                    <FileText className="mr-2 h-4 w-4" />
                                                    Open transcript
                                                    <ExternalLink className="ml-2 h-3.5 w-3.5" />
                                                </Link>
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))
                            ) : (
                                <TableRow>
                                    <TableCell colSpan={8} className="h-36 text-center">
                                        <div className="flex flex-col items-center gap-2 text-muted-foreground">
                                            <FileText className="h-6 w-6" />
                                            <span>{appliedSearch ? 'No Vidya transcripts match that search.' : 'No Vidya call transcripts yet.'}</span>
                                            {appliedSearch && (
                                                <Button variant="link" className="h-auto p-0" onClick={() => setSearch('')}>
                                                    Clear search
                                                </Button>
                                            )}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            )}
                        </TableBody>
                    </Table>
                </div>

                {results && results.total_pages > 1 && (
                    <div className="flex items-center justify-between gap-4">
                        <p className="text-sm text-muted-foreground">
                            Page {results.page} of {results.total_pages} · {results.total_count} transcripts
                        </p>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={page <= 1 || loading}
                                onClick={() => setPage((current) => Math.max(1, current - 1))}
                            >
                                <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={page >= results.total_pages || loading}
                                onClick={() => setPage((current) => Math.min(results.total_pages, current + 1))}
                            >
                                Next <ChevronRight className="ml-1 h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                )}
            </PageSection>
        </PageLayout>
    );
}
