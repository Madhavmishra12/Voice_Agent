'use client';

import { CheckCircle2, FileText, HardDrive, Layers, Loader2, Pencil, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  deleteDocumentApiV1KnowledgeBaseDocumentsDocumentUuidDelete,
  listDocumentsApiV1KnowledgeBaseDocumentsGet,
} from '@/client/sdk.gen';
import type { DocumentResponseSchema } from '@/client/types.gen';
import { ListEmpty, ListTable, ListToolbar, StatTiles } from '@/components/list-page/ListPage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useOrganizationTimezone } from '@/hooks/useOrganizationTimezone';
import { formatDateTime } from '@/lib/dateTime';
import logger from '@/lib/logger';

import DocumentEditor, { isEditableDocument } from './DocumentEditor';

interface DocumentListProps {
  refreshTrigger: number;
  /** Extra toolbar buttons, e.g. Upload. */
  actions?: ReactNode;
  /** Only show sources in this knowledge base. */
  knowledgeBaseUuid?: string;
  /** Documents managed elsewhere on the page (e.g. the FAQ document). */
  hiddenUuids?: string[];
  /** Hide the stat tiles (the page shows its own). */
  compact?: boolean;
  /** Called after each load, e.g. so the page can refresh its own counts. */
  onLoaded?: (documents: DocumentResponseSchema[]) => void;
}

type StatusTab = 'all' | 'ready' | 'processing' | 'failed';
type SortKey = 'recent' | 'name' | 'size';
const COLUMNS = 'minmax(240px,2.6fr) 130px 110px 90px 80px 170px 90px';

const statusGroup = (doc: DocumentResponseSchema): Exclude<StatusTab, 'all'> =>
  doc.processing_status === 'completed' ? 'ready'
    : doc.processing_status === 'failed' ? 'failed' : 'processing';

const isBusy = (doc: DocumentResponseSchema) =>
  doc.processing_status === 'processing' || doc.processing_status === 'pending';

const canOpen = (doc: DocumentResponseSchema) =>
  isEditableDocument(doc.filename) && !isBusy(doc);

export default function DocumentList({ refreshTrigger, actions, knowledgeBaseUuid, hiddenUuids, compact, onLoaded }: DocumentListProps) {
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const organizationTimezone = useOrganizationTimezone();
  // `/files?document=<uuid>` deep-links to one document (e.g. from an agent
  // node's knowledge base section): scroll to it and open it when editable.
  const focusedUuid = useSearchParams().get('document');
  const focusedRowRef = useRef<HTMLDivElement | null>(null);
  const focusHandledRef = useRef(false);
  const [documents, setDocuments] = useState<DocumentResponseSchema[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [tab, setTab] = useState<StatusTab>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [error, setError] = useState<string | null>(null);
  const [editingDoc, setEditingDoc] = useState<DocumentResponseSchema | null>(null);

  const fetchDocuments = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);

      const response = await listDocumentsApiV1KnowledgeBaseDocumentsGet({
        query: {
          limit: 100,
          offset: 0,
          ...(knowledgeBaseUuid ? { knowledge_base_uuid: knowledgeBaseUuid } : {}),
        },
      });

      if (response.error || !response.data) {
        throw new Error('Failed to fetch documents');
      }

      const hidden = new Set(hiddenUuids ?? []);
      const rows = response.data.documents.filter((doc) => !hidden.has(doc.document_uuid));
      setDocuments(rows);
      onLoadedRef.current?.(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch documents');
      logger.error('Error fetching documents:', err);
    } finally {
      setIsLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knowledgeBaseUuid, (hiddenUuids ?? []).join(',')]);

  // Fetch documents on mount and when refreshTrigger changes
  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments, refreshTrigger]);

  // Poll for documents that are processing
  useEffect(() => {
    const processingDocs = documents.filter(
      (doc) => doc.processing_status === 'processing' || doc.processing_status === 'pending'
    );

    if (processingDocs.length === 0) return;

    const pollInterval = setInterval(() => {
      logger.info(`Polling for ${processingDocs.length} processing documents...`);
      fetchDocuments();
    }, 5000); // Poll every 5 seconds

    return () => clearInterval(pollInterval);
  }, [documents, fetchDocuments]);

  useEffect(() => {
    if (!focusedUuid || focusHandledRef.current || isLoading) return;
    const doc = documents.find((d) => d.document_uuid === focusedUuid);
    if (!doc) return;
    focusHandledRef.current = true;
    focusedRowRef.current?.scrollIntoView?.({ block: 'center' });
    if (canOpen(doc)) setEditingDoc(doc);
  }, [documents, focusedUuid, isLoading]);

  const handleDelete = async (documentUuid: string, filename: string) => {
    if (!confirm(`Are you sure you want to delete "${filename}"?`)) return;

    try {
      const response = await deleteDocumentApiV1KnowledgeBaseDocumentsDocumentUuidDelete({
        path: {
          document_uuid: documentUuid,
        },
      });

      if (response.error) {
        throw new Error('Failed to delete document');
      }

      toast.success(`Deleted "${filename}"`);
      fetchDocuments();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete document');
      logger.error('Error deleting document:', err);
    }
  };

  const getStatusBadge = (doc: DocumentResponseSchema) => {
    // A previously indexed document keeps serving agents while it is re-indexed
    // after an edit, and after that re-index fails.
    if (doc.has_live_content && isBusy(doc)) {
      return (
        <Badge variant="secondary" className="animate-pulse">
          Updating
        </Badge>
      );
    }
    if (doc.has_live_content && doc.processing_status === 'failed') {
      return <Badge variant="destructive">Update failed</Badge>;
    }
    switch (doc.processing_status) {
      case 'completed':
        return <Badge variant="success">Completed</Badge>;
      case 'processing':
        return (
          <Badge variant="secondary" className="animate-pulse">
            Processing
          </Badge>
        );
      case 'pending':
        return <Badge variant="outline">Pending</Badge>;
      case 'failed':
        return <Badge variant="destructive">Failed</Badge>;
      default:
        return <Badge variant="outline">{doc.processing_status}</Badge>;
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
  };

  const counts = useMemo(() => {
    const c = { ready: 0, processing: 0, failed: 0 };
    for (const doc of documents) c[statusGroup(doc)] += 1;
    return c;
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const rows = documents.filter((doc) =>
      (tab === 'all' || statusGroup(doc) === tab) && doc.filename.toLowerCase().includes(q));
    return rows.sort((a, b) =>
      sort === 'name' ? a.filename.localeCompare(b.filename)
        : sort === 'size' ? b.file_size_bytes - a.file_size_bytes
          : new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [documents, searchQuery, tab, sort]);

  const totalChunks = documents.reduce((sum, doc) =>
    sum + (doc.processing_status === 'completed' && doc.retrieval_mode !== 'full_document' ? doc.total_chunks || 0 : 0), 0);
  const totalBytes = documents.reduce((sum, doc) => sum + (doc.file_size_bytes || 0), 0);

  if (isLoading && documents.length === 0) {
    return (
      <div className="space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between p-4 border rounded-lg">
            <div className="space-y-2 flex-1">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-64" />
            </div>
            <Skeleton className="h-8 w-24" />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ListToolbar
        search={searchQuery}
        onSearch={setSearchQuery}
        placeholder={knowledgeBaseUuid ? 'Search sources...' : 'Search documents...'}
        tabs={[
          { key: 'all', label: 'All', count: documents.length },
          { key: 'ready', label: 'Ready', count: counts.ready },
          { key: 'processing', label: 'Processing', count: counts.processing },
          { key: 'failed', label: 'Failed', count: counts.failed },
        ]}
        tab={tab}
        onTab={setTab}
        sorts={[{ key: 'recent', label: 'Most recent' }, { key: 'name', label: 'Name A–Z' }, { key: 'size', label: 'Largest first' }]}
        sort={sort}
        onSort={setSort}
        actions={<>
          <Button variant="outline" size="icon" aria-label="Refresh documents" className="h-10 w-10 rounded-xl border-border" onClick={fetchDocuments} disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>
          {actions}
        </>}
      />

      {!compact && <StatTiles items={[
        { label: 'Total documents', value: documents.length, icon: FileText },
        { label: 'Ready', value: counts.ready, icon: CheckCircle2 },
        { label: 'Processing', value: counts.processing, icon: Loader2 },
        { label: 'Total chunks', value: totalChunks, icon: Layers },
        { label: 'Storage used', value: formatFileSize(totalBytes), icon: HardDrive },
      ]} />}

      <ListTable
        columns={COLUMNS}
        headers={[
          { label: 'Name' }, { label: 'Status' }, { label: 'Mode' }, { label: 'Size', align: 'right' },
          { label: 'Chunks', align: 'right' }, { label: 'Uploaded' }, { label: 'Actions', align: 'right' },
        ]}
        empty={filteredDocuments.length === 0 ? (
          <ListEmpty
            icon={documents.length === 0 ? FileText : XCircle}
            title={searchQuery || tab !== 'all' ? 'No documents match your search' : 'No documents uploaded yet'}
            text={documents.length === 0 ? 'Upload a PDF, Word or text file. Your agents use it to answer questions on calls.' : 'Try another tab or clear the search.'}
          />
        ) : undefined}
      >
        {filteredDocuments.map((doc) => (
          <div
            key={doc.document_uuid}
            ref={doc.document_uuid === focusedUuid ? focusedRowRef : undefined}
            role={canOpen(doc) ? 'button' : undefined}
            tabIndex={canOpen(doc) ? 0 : undefined}
            aria-label={canOpen(doc) ? `Edit ${doc.filename}` : undefined}
            aria-current={doc.document_uuid === focusedUuid ? 'true' : undefined}
            className={`grid items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/50 ${
              canOpen(doc)
                ? 'cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
                : ''
            } ${doc.document_uuid === focusedUuid ? 'ring-2 ring-inset ring-primary/60' : ''}`}
            style={{ gridTemplateColumns: COLUMNS }}
            onClick={canOpen(doc) ? () => setEditingDoc(doc) : undefined}
            onKeyDown={(event) => {
              if (!canOpen(doc) || event.target !== event.currentTarget) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setEditingDoc(doc);
              }
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-raised text-primary">
                <FileText className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{doc.filename}</p>
                {doc.source_url && (
                  <p className="truncate text-xs text-muted-foreground" title={doc.source_url}>Web page · {doc.source_url}</p>
                )}
                {doc.has_live_content && isBusy(doc) && (
                  <p className="text-xs text-muted-foreground">Agents keep using the previous version until the update finishes.</p>
                )}
                {doc.processing_error && (
                  <p className="truncate text-xs text-destructive" title={doc.processing_error}>
                    Error: {doc.processing_error}
                    {doc.has_live_content && ' Agents are still using the previous version.'}
                  </p>
                )}
                {doc.processing_status === 'failed' &&
                 doc.docling_metadata &&
                 typeof doc.docling_metadata === 'object' &&
                 'duplicate_of' in doc.docling_metadata && (
                  <p className="text-xs text-muted-foreground">Duplicate of another document</p>
                )}
              </div>
            </div>
            <div>{getStatusBadge(doc)}</div>
            <div>
              <Badge variant="outline" className="text-xs">{doc.retrieval_mode === 'full_document' ? 'Full document' : 'Chunked'}</Badge>
            </div>
            <span className="text-right text-sm tabular-nums text-secondary-foreground">{formatFileSize(doc.file_size_bytes)}</span>
            <span className="text-right text-sm tabular-nums text-secondary-foreground">
              {doc.processing_status === 'completed' && doc.retrieval_mode !== 'full_document' ? doc.total_chunks : '—'}
            </span>
            <span className="text-sm text-muted-foreground">{formatDateTime(doc.created_at, organizationTimezone)}</span>
            <div className="flex justify-end gap-0.5" onClick={(event) => event.stopPropagation()}>
              {isEditableDocument(doc.filename) && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Open editor for ${doc.filename}`}
                  className="text-muted-foreground hover:bg-accent"
                  onClick={() => setEditingDoc(doc)}
                  disabled={isBusy(doc)}
                  title={isBusy(doc) ? 'Available once processing finishes' : 'Edit'}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete ${doc.filename}`}
                title="Delete"
                onClick={() => handleDelete(doc.document_uuid, doc.filename)}
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
      </ListTable>

      <DocumentEditor
        doc={editingDoc}
        onClose={() => setEditingDoc(null)}
        onSaved={() => {
          setEditingDoc(null);
          fetchDocuments();
        }}
      />
    </div>
  );
}
