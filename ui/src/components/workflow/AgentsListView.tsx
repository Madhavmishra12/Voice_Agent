'use client';

import {
    Archive,
    Bot,
    Check,
    Folder as FolderIcon,
    FolderInput,
    Folders,
    Inbox,
    Pencil,
    PhoneCall,
    Play,
    RotateCcw,
    Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

import {
    deleteFolderApiV1FolderFolderIdDelete,
    moveWorkflowToFolderApiV1WorkflowWorkflowIdFolderPut,
    renameFolderApiV1FolderFolderIdPut,
    updateWorkflowStatusApiV1WorkflowWorkflowIdStatusPut,
} from '@/client/sdk.gen';
import type { FolderResponse, WorkflowListResponse } from '@/client/types.gen';
import { ListEmpty, ListTable, ListToolbar, StatTiles, StatusPill } from '@/components/list-page/ListPage';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useOrganizationTimezone } from '@/hooks/useOrganizationTimezone';
import { formatDate } from '@/lib/dateTime';

import { FolderFormDialog } from './folders/FolderFormDialog';

type Tab = 'all' | 'active' | 'archived';
type Sort = 'recent' | 'name' | 'calls';
const UNCATEGORIZED = 'none';
const COLUMNS = 'minmax(220px,2.4fr) 110px minmax(140px,1.2fr) 80px 130px 230px';

interface AgentsListViewProps {
    workflows: WorkflowListResponse[];
    folders: FolderResponse[];
    actions: ReactNode;
}

/** AI Agents list: search, status tabs, folder filter, totals and one table. */
export function AgentsListView({ workflows, folders, actions }: AgentsListViewProps) {
    const router = useRouter();
    const timezone = useOrganizationTimezone();
    const [isPending, startTransition] = useTransition();
    const [search, setSearch] = useState('');
    const [tab, setTab] = useState<Tab>('active');
    const [sort, setSort] = useState<Sort>('recent');
    const [folderFilter, setFolderFilter] = useState<string>('all');
    const [busyId, setBusyId] = useState<number | null>(null);
    const [renaming, setRenaming] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);

    const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
    const folderOf = (w: WorkflowListResponse) => (w.folder_id != null ? folderById.get(w.folder_id) : undefined);
    const selectedFolder = folderFilter !== 'all' && folderFilter !== UNCATEGORIZED ? folderById.get(Number(folderFilter)) : undefined;

    const active = workflows.filter((w) => w.status === 'active');
    const archived = workflows.filter((w) => w.status === 'archived');
    const totalCalls = workflows.reduce((sum, w) => sum + (w.total_runs || 0), 0);

    const visible = useMemo(() => {
        const q = search.trim().toLowerCase();
        const rows = workflows.filter((w) => {
            if (tab !== 'all' && w.status !== tab) return false;
            if (folderFilter === UNCATEGORIZED && folderOf(w)) return false;
            if (selectedFolder && w.folder_id !== selectedFolder.id) return false;
            return !q || w.name.toLowerCase().includes(q) || String(w.id) === q;
        });
        return rows.sort((a, b) =>
            sort === 'name' ? a.name.localeCompare(b.name)
                : sort === 'calls' ? (b.total_runs || 0) - (a.total_runs || 0)
                    : new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [workflows, search, tab, sort, folderFilter, selectedFolder]);

    const refresh = () => startTransition(() => router.refresh());

    const toggleArchive = async (w: WorkflowListResponse) => {
        const status = w.status === 'active' ? 'archived' : 'active';
        setBusyId(w.id);
        try {
            const res = await updateWorkflowStatusApiV1WorkflowWorkflowIdStatusPut({ path: { workflow_id: w.id }, body: { status } });
            if (res.error) throw new Error();
            toast.success(status === 'archived' ? `${w.name} archived` : `${w.name} restored`);
            refresh();
        } catch {
            toast.error(status === 'archived' ? 'Could not archive the agent' : 'Could not restore the agent');
        } finally {
            setBusyId(null);
        }
    };

    const move = async (w: WorkflowListResponse, folderId: number | null) => {
        setBusyId(w.id);
        try {
            const res = await moveWorkflowToFolderApiV1WorkflowWorkflowIdFolderPut({ path: { workflow_id: w.id }, body: { folder_id: folderId } });
            if (res.error) throw new Error();
            toast.success(folderId === null ? 'Moved to Uncategorized' : 'Agent moved');
            refresh();
        } catch {
            toast.error('Could not move the agent');
        } finally {
            setBusyId(null);
        }
    };

    const renameFolder = async (name: string) => {
        if (!selectedFolder) return;
        const res = await renameFolderApiV1FolderFolderIdPut({ path: { folder_id: selectedFolder.id }, body: { name } });
        if (res.error) {
            const detail = (res.error as { detail?: string })?.detail ?? 'Could not rename the folder';
            toast.error(detail);
            throw new Error(detail);
        }
        toast.success('Folder renamed');
        refresh();
    };

    const deleteFolder = async () => {
        if (!selectedFolder) return;
        const res = await deleteFolderApiV1FolderFolderIdDelete({ path: { folder_id: selectedFolder.id } });
        if (res.error) {
            toast.error('Could not delete the folder');
            return;
        }
        toast.success(`Folder "${selectedFolder.name}" deleted`);
        setConfirmDelete(false);
        setFolderFilter('all');
        refresh();
    };

    const folderCount = selectedFolder ? workflows.filter((w) => w.folder_id === selectedFolder.id).length : 0;

    return (
        <div className="space-y-5">
            <ListToolbar
                search={search}
                onSearch={setSearch}
                placeholder="Search agents…"
                tabs={[
                    { key: 'all', label: 'All', count: workflows.length },
                    { key: 'active', label: 'Active', count: active.length },
                    { key: 'archived', label: 'Archived', count: archived.length },
                ]}
                tab={tab}
                onTab={setTab}
                sorts={[{ key: 'recent', label: 'Most recent' }, { key: 'name', label: 'Name A–Z' }, { key: 'calls', label: 'Most calls' }]}
                sort={sort}
                onSort={setSort}
                actions={actions}
            />

            <StatTiles items={[
                { label: 'Total agents', value: workflows.length, icon: Bot },
                { label: 'Active', value: active.length, icon: Play },
                { label: 'Total calls', value: totalCalls, icon: PhoneCall },
                { label: 'Folders', value: folders.length, icon: Folders },
                { label: 'Archived', value: archived.length, icon: Archive },
            ]} />

            {folders.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-sm text-muted-foreground">
                        <FolderIcon className="h-4 w-4" />
                        <span className="sr-only">Folder</span>
                        <select
                            value={folderFilter}
                            onChange={(e) => setFolderFilter(e.target.value)}
                            className="h-9 rounded-xl border border-border bg-card px-3 text-sm text-foreground"
                        >
                            <option value="all">All folders</option>
                            <option value={UNCATEGORIZED}>Uncategorized</option>
                            {folders.map((f) => <option key={f.id} value={String(f.id)}>{f.name}</option>)}
                        </select>
                    </label>
                    {selectedFolder && (
                        <>
                            <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" onClick={() => setRenaming(true)}><Pencil className="mr-1 h-3.5 w-3.5" />Rename</Button>
                            <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="mr-1 h-3.5 w-3.5" />Delete folder</Button>
                        </>
                    )}
                </div>
            )}

            <ListTable
                columns={COLUMNS}
                headers={[{ label: 'Name' }, { label: 'Status' }, { label: 'Folder' }, { label: 'Calls', align: 'right' }, { label: 'Created' }, { label: 'Actions', align: 'right' }]}
                empty={visible.length === 0 ? (
                    <ListEmpty
                        icon={Bot}
                        title={workflows.length === 0 ? 'No agents yet' : 'No agents in this view'}
                        text={workflows.length === 0 ? 'Create your first AI voice agent to start calling leads.' : 'Try another tab or folder, or clear the search.'}
                    />
                ) : undefined}
            >
                {visible.map((w) => {
                    const folder = folderOf(w);
                    const isArchived = w.status === 'archived';
                    return (
                        <div
                            key={w.id}
                            role="link"
                            tabIndex={0}
                            aria-label={`Edit ${w.name}`}
                            onClick={() => router.push(`/workflow/${w.id}`)}
                            onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); router.push(`/workflow/${w.id}`); }
                            }}
                            className="grid cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-raised/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                            style={{ gridTemplateColumns: COLUMNS }}
                        >
                            <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">{w.name}</p>
                                <p className="text-xs text-muted-foreground">ID {w.id}</p>
                            </div>
                            <div><StatusPill tone={isArchived ? 'muted' : 'live'}>{isArchived ? 'Archived' : 'Active'}</StatusPill></div>
                            <span className="truncate text-sm text-secondary-foreground">{folder?.name ?? <span className="text-muted-foreground">Uncategorized</span>}</span>
                            <span className="text-right tabular-nums text-foreground">{w.total_runs || 0}</span>
                            <span className="text-sm text-muted-foreground">{formatDate(w.created_at, timezone)}</span>
                            <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                                <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" onClick={() => router.push(`/workflow/${w.id}`)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                                {!isArchived && folders.length > 0 && (
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" disabled={busyId === w.id || isPending}><FolderInput className="mr-1 h-3.5 w-3.5" />Move</Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className="w-52">
                                            <DropdownMenuLabel>Move to folder</DropdownMenuLabel>
                                            <DropdownMenuSeparator />
                                            <DropdownMenuItem disabled={!folder} onClick={() => void move(w, null)}>
                                                <Inbox size={14} className="mr-2" />Uncategorized{!folder && <Check size={14} className="ml-auto" />}
                                            </DropdownMenuItem>
                                            {folders.map((f) => (
                                                <DropdownMenuItem key={f.id} disabled={f.id === folder?.id} onClick={() => void move(w, f.id)}>
                                                    <FolderIcon size={14} className="mr-2" /><span className="truncate">{f.name}</span>
                                                    {f.id === folder?.id && <Check size={14} className="ml-auto shrink-0" />}
                                                </DropdownMenuItem>
                                            ))}
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                )}
                                <Button variant="ghost" size="sm" className="text-muted-foreground hover:bg-accent" disabled={busyId === w.id || isPending} onClick={() => void toggleArchive(w)}>
                                    {isArchived ? <><RotateCcw className="mr-1 h-3.5 w-3.5" />Restore</> : <><Archive className="mr-1 h-3.5 w-3.5" />Archive</>}
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </ListTable>

            {selectedFolder && (
                <>
                    <FolderFormDialog open={renaming} onOpenChange={setRenaming} title="Rename folder" initialName={selectedFolder.name} submitLabel="Rename" onSubmit={renameFolder} />
                    <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
                        <AlertDialogContent>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Delete “{selectedFolder.name}”?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    The {folderCount} agent{folderCount === 1 ? '' : 's'} in this folder won’t be deleted; they move to Uncategorized.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={(e) => { e.preventDefault(); void deleteFolder(); }}>Delete folder</AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </>
            )}
        </div>
    );
}
