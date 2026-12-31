"use client";

import { AlertTriangle, CheckCircle2, Copy, FileText, Loader2, RefreshCw, RotateCcw, Search, Trash2, Upload, UserRound, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import {
    CANDIDATE_STATUSES,
    type CandidateStatus,
    candidateStatus,
    type CandidateSummary,
    type Capabilities,
    formatExperience,
    recruitmentApi,
    type Resume,
    RESUME_STATUS_LABELS,
} from "@/lib/recruitmentApi";
import { cn } from "@/lib/utils";

const FIELD = "h-10 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const PAGE_SIZE = 50;
const ACCEPT = ".pdf,.docx,.doc,.rtf,.odt,.txt,.png,.jpg,.jpeg,.tif,.tiff,.webp";

function ResumeStatusIcon({ status }: { status: Resume["status"] }) {
    if (status === "pending" || status === "processing") return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand" />;
    if (status === "parsed") return <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />;
    if (status === "duplicate") return <Copy className="h-4 w-4 shrink-0 text-muted-foreground" />;
    return <XCircle className="h-4 w-4 shrink-0 text-destructive" />;
}

export default function CandidatesPage() {
    const { user, loading: authLoading } = useAuth();
    const router = useRouter();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
    const [uploading, setUploading] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [resumes, setResumes] = useState<Resume[]>([]);
    const [counts, setCounts] = useState<Partial<Record<Resume["status"], number>>>({});

    const [candidates, setCandidates] = useState<CandidateSummary[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [skills, setSkills] = useState("");
    const [minYears, setMinYears] = useState("");
    const [location, setLocation] = useState("");
    const [status, setStatus] = useState<CandidateStatus | "all">("all");
    const [reviewOnly, setReviewOnly] = useState(false);

    const skillList = useMemo(() => skills.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10), [skills]);

    const loadCandidates = useCallback(async () => {
        setError(null);
        try {
            const years = Number(minYears);
            const result = await recruitmentApi.candidates({
                search: search.trim() || undefined,
                skill: skillList,
                min_years: minYears && Number.isFinite(years) && years >= 0 ? years : undefined,
                location: location.trim() || undefined,
                status: status === "all" ? undefined : status,
                needs_review: reviewOnly ? true : undefined,
                limit: PAGE_SIZE,
                offset: page * PAGE_SIZE,
            });
            setCandidates(result.candidates);
            setTotal(result.total);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load candidates.");
        } finally {
            setLoading(false);
        }
    }, [search, skillList, minYears, location, status, reviewOnly, page]);

    const loadResumes = useCallback(async () => {
        try {
            const result = await recruitmentApi.resumes({ status: ["pending", "processing", "failed", "duplicate"], limit: 30 });
            setResumes(result.resumes);
            setCounts(result.counts);
        } catch {
            /* the queue is secondary; candidate errors are shown */
        }
    }, []);

    useEffect(() => {
        if (authLoading || !user) return;
        const timer = setTimeout(() => void loadCandidates(), search || skills || location || minYears ? 300 : 0);
        return () => clearTimeout(timer);
    }, [authLoading, user, loadCandidates, search, skills, location, minYears]);

    useEffect(() => {
        if (authLoading || !user) return;
        void loadResumes();
        recruitmentApi.capabilities().then(setCapabilities).catch(() => undefined);
    }, [authLoading, user, loadResumes]);

    // While resumes are being read, refresh the queue and the list.
    const busy = resumes.some((r) => r.status === "pending" || r.status === "processing");
    useEffect(() => {
        if (!busy) return;
        const timer = setInterval(() => {
            void loadResumes();
            void loadCandidates();
        }, 3000);
        return () => clearInterval(timer);
    }, [busy, loadResumes, loadCandidates]);

    useEffect(() => setPage(0), [search, skills, minYears, location, status, reviewOnly]);

    const uploadFiles = async (fileList: FileList | File[]) => {
        const files = Array.from(fileList);
        if (!files.length) return;
        const max = capabilities?.max_files ?? 50;
        if (files.length > max) {
            toast.error(`Upload at most ${max} resumes at a time.`);
            return;
        }
        setUploading(true);
        try {
            const result = await recruitmentApi.upload(files);
            const added = result.resumes.filter((r) => r.status !== "duplicate").length;
            const duplicates = result.resumes.length - added;
            if (added) toast.success(`${added} resume${added === 1 ? "" : "s"} uploaded. Reading them now…`);
            if (duplicates) toast.info(`${duplicates} already in your database, skipped.`);
            result.errors.forEach((e) => toast.error(e.error));
            await loadResumes();
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not upload the resumes.");
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const onDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setDragging(false);
        if (!uploading) void uploadFiles(event.dataTransfer.files);
    };

    const retry = async (resume: Resume) => {
        try {
            await recruitmentApi.retryResume(resume.id);
            await loadResumes();
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not retry the resume.");
        }
    };

    const removeResume = async (resume: Resume) => {
        try {
            await recruitmentApi.deleteResume(resume.id);
            setResumes((current) => current.filter((r) => r.id !== resume.id));
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not delete the resume.");
        }
    };

    const changeStatus = async (candidate: CandidateSummary, next: CandidateStatus) => {
        setCandidates((current) => current.map((c) => (c.id === candidate.id ? { ...c, status: next } : c)));
        try {
            await recruitmentApi.updateCandidate(candidate.id, { status: next });
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not change the status.");
            await loadCandidates();
        }
    };

    const filtered = Boolean(search || skillList.length || minYears || location || status !== "all" || reviewOnly);
    const reviewCount = useMemo(() => candidates.filter((c) => c.needs_review).length, [candidates]);
    const missingTools = capabilities && (!capabilities.ocr || !capabilities.legacy_office);

    return (
        <PageLayout
            title="Candidates"
            description="Upload resumes and the AI turns each one into a profile: contact details, work history, skills and education."
            actions={<Button onClick={() => fileInputRef.current?.click()} disabled={uploading}>{uploading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Upload resumes</Button>}
        >
            <input ref={fileInputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => e.target.files && void uploadFiles(e.target.files)} />

            <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-dashed px-4 py-3 text-sm transition-colors", dragging ? "border-primary bg-primary/10" : "border-border")}
            >
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <p className="text-foreground">Drop resumes here or <button type="button" className="font-medium text-brand underline-offset-4 hover:underline" onClick={() => fileInputRef.current?.click()}>choose files</button></p>
                <p className="text-muted-foreground">PDF, Word, RTF, ODT, text or images, up to {capabilities?.max_files ?? 50} files at once, {capabilities?.max_file_mb ?? 10} MB each</p>
                {missingTools && (
                    <p className="basis-full pl-8 text-xs text-muted-foreground">
                        {!capabilities.ocr && "Scanned resumes need text recognition (Tesseract) on the server. "}
                        {!capabilities.legacy_office && "Old .doc, .rtf and .odt files need LibreOffice on the server."}
                    </p>
                )}
            </div>

            {resumes.length > 0 && (
                <div className="rounded-md border border-border bg-card">
                    <div className="flex items-center justify-between border-b border-border px-4 py-3">
                        <p className="text-sm font-semibold text-foreground">Recent uploads</p>
                        <p className="text-xs text-muted-foreground">
                            {[
                                counts.pending || counts.processing ? `${(counts.pending ?? 0) + (counts.processing ?? 0)} reading` : "",
                                counts.failed ? `${counts.failed} failed` : "",
                                counts.parsed ? `${counts.parsed} added` : "",
                            ].filter(Boolean).join(" · ")}
                        </p>
                    </div>
                    <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto">
                        {resumes.map((resume) => (
                            <li key={resume.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                                <ResumeStatusIcon status={resume.status} />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate font-medium text-foreground">{resume.filename}</p>
                                    <p className={cn("truncate text-xs", resume.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
                                        {resume.error || RESUME_STATUS_LABELS[resume.status]}
                                    </p>
                                </div>
                                {resume.candidate_id && (
                                    <Link href={`/recruitment/candidates/${resume.candidate_id}`} className="text-xs text-brand hover:underline">Open profile</Link>
                                )}
                                {resume.status === "failed" && (
                                    <Button size="sm" variant="ghost" onClick={() => void retry(resume)}><RotateCcw className="mr-1 h-3.5 w-3.5" />Retry</Button>
                                )}
                                {(resume.status === "failed" || resume.status === "duplicate") && (
                                    <Button size="icon" variant="ghost" aria-label={`Remove ${resume.filename}`} onClick={() => void removeResume(resume)}><Trash2 className="h-4 w-4" /></Button>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p>}

            <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email, phone, title, company" aria-label="Search candidates" className={cn(FIELD, "pl-9")} />
                </div>
                <Input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Skills, e.g. python, sql" aria-label="Must have skills" className={cn(FIELD, "w-52")} />
                <Input value={minYears} onChange={(e) => setMinYears(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Min. years" aria-label="Minimum years of experience" className={cn(FIELD, "w-28")} />
                <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location" aria-label="Location" className={cn(FIELD, "w-36")} />
                <Select value={status} onValueChange={(value) => setStatus(value as CandidateStatus | "all")}>
                    <SelectTrigger className={cn(FIELD, "w-40")} aria-label="Status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Any status</SelectItem>
                        {CANDIDATE_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                    </SelectContent>
                </Select>
                <button type="button" aria-pressed={reviewOnly} onClick={() => setReviewOnly(!reviewOnly)}
                    className={cn("flex h-10 items-center gap-1.5 rounded-lg border px-3 text-sm transition", reviewOnly ? "border-warning/50 bg-warning/10 text-warning" : "border-border text-muted-foreground hover:text-foreground")}>
                    <AlertTriangle className="h-4 w-4" />Needs a check
                </button>
                <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => { void loadCandidates(); void loadResumes(); }}><RefreshCw className="h-4 w-4" /></Button>
            </div>

            {loading ? (
                <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div>
            ) : candidates.length === 0 ? (
                <div className="flex flex-col items-center rounded-md border border-dashed border-border bg-card/60 py-20 text-center">
                    <span className="flex h-14 w-14 items-center justify-center rounded-md bg-accent text-brand"><UserRound className="h-7 w-7" /></span>
                    <p className="mt-4 font-semibold text-foreground">{filtered ? "No candidates match these filters" : "No candidates yet"}</p>
                    <p className="mt-1 max-w-sm text-sm text-muted-foreground">{filtered ? "Try fewer skills or a lower experience." : "Upload a few resumes above. Each one becomes a profile in about half a minute."}</p>
                </div>
            ) : (
                <>
                    <p className="text-sm text-muted-foreground">
                        {total} candidate{total === 1 ? "" : "s"}{reviewCount ? ` · ${reviewCount} on this page need a check` : ""}
                    </p>
                    <div className="overflow-x-auto rounded-md border border-border bg-card">
                        <table className="w-full min-w-[900px] text-sm">
                            <thead>
                                <tr className="border-b border-border bg-card text-left text-xs text-muted-foreground">
                                    <th className="px-4 py-2.5 font-medium">Candidate</th>
                                    <th className="px-4 py-2.5 font-medium">Current role</th>
                                    <th className="px-4 py-2.5 font-medium">Experience</th>
                                    <th className="px-4 py-2.5 font-medium">Top skills</th>
                                    <th className="px-4 py-2.5 font-medium">Location</th>
                                    <th className="px-4 py-2.5 font-medium">Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {candidates.map((c) => (
                                    <tr key={c.id} className="cursor-pointer border-b border-border/70 align-top transition-colors last:border-0 hover:bg-raised/60" onClick={() => router.push(`/recruitment/candidates/${c.id}`)}>
                                        <td className={cn("border-l-2 px-4 py-3", c.needs_review ? "border-l-warning" : "border-l-transparent")}>
                                            <Link href={`/recruitment/candidates/${c.id}`} className="font-medium text-foreground hover:underline" onClick={(e) => e.stopPropagation()}>{c.full_name || "Name not found"}</Link>
                                            <p className="text-xs text-muted-foreground">{c.email || c.phone || "No contact details"}</p>
                                            {c.needs_review && (
                                                <p className="mt-1 flex items-center gap-1 whitespace-nowrap text-xs font-medium text-warning" title={c.review_reasons.join("\n")}>
                                                    <AlertTriangle className="h-3 w-3 shrink-0" />Needs a check
                                                </p>
                                            )}
                                        </td>
                                        <td className="px-4 py-3">
                                            <p className="text-foreground">{c.current_title || c.headline || "—"}</p>
                                            <p className="text-xs text-muted-foreground">{c.current_company}</p>
                                        </td>
                                        <td className="whitespace-nowrap px-4 py-3 tabular-nums text-foreground">{formatExperience(c.total_experience_months)}</td>
                                        <td className="max-w-xs px-4 py-3">
                                            <div className="flex flex-wrap gap-1">
                                                {c.top_skills.slice(0, 6).map((skill) => (
                                                    <span key={skill} className="rounded-sm bg-raised px-1.5 py-0.5 text-xs text-secondary-foreground">{skill}</span>
                                                ))}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-secondary-foreground">{c.current_location || "—"}</td>
                                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                                            <Select value={c.status} onValueChange={(value) => void changeStatus(c, value as CandidateStatus)}>
                                                <SelectTrigger aria-label={`Status of ${c.full_name}`} className="h-8 w-36 border-transparent bg-transparent px-2 text-sm shadow-none hover:border-border dark:bg-transparent">
                                                    <span className="flex items-center gap-2">
                                                        <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", candidateStatus(c.status).dot)} />
                                                        <SelectValue />
                                                    </span>
                                                </SelectTrigger>
                                                <SelectContent>{CANDIDATE_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                                            </Select>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {total > PAGE_SIZE && (
                        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
                            <span>{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}</span>
                            <Button size="sm" variant="outline" className="border-border" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
                            <Button size="sm" variant="outline" className="border-border" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>Next</Button>
                        </div>
                    )}
                </>
            )}
        </PageLayout>
    );
}
