"use client";

import { AlertTriangle, ArrowLeft, Award,Briefcase, CheckCircle2, ExternalLink, FileText, GraduationCap, Loader2, Mail, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { PageLayout } from "@/components/layout/PageLayout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import {
    type Candidate,
    CANDIDATE_STATUSES,
    type CandidateStatus,
    candidateStatus,
    type CandidateUpdate,
    type Education,
    type Experience,
    formatExperience,
    formatMonth,
    recruitmentApi,
    RESUME_STATUS_LABELS,
    type ResumeDetail,
    type Skill,
} from "@/lib/recruitmentApi";
import { cn } from "@/lib/utils";

const FIELD = "h-10 border-border bg-raised text-foreground placeholder:text-muted-foreground";
const AREA = "border-border bg-raised text-foreground placeholder:text-muted-foreground";

function Section({ title, icon: Icon, action, children }: { title: string; icon: typeof Briefcase; action?: React.ReactNode; children: React.ReactNode }) {
    return (
        <section className="rounded-md border border-border bg-card p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-base font-semibold text-foreground"><Icon className="h-4 w-4 text-brand" />{title}</h2>
                {action}
            </div>
            {children}
        </section>
    );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
    return (
        <div>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-sm text-foreground">{value || <span className="text-muted-foreground">Not given</span>}</p>
        </div>
    );
}

function money(amount: number | null, currency: string | null, period: string | null) {
    if (amount === null) return "";
    let text: string;
    try {
        text = new Intl.NumberFormat(undefined, { style: currency ? "currency" : "decimal", currency: currency || undefined, maximumFractionDigits: 0 }).format(amount);
    } catch {
        text = `${amount.toLocaleString()} ${currency ?? ""}`.trim();
    }
    return period ? `${text} / ${period}` : text;
}

type ProfileForm = {
    full_name: string; email: string; phone: string; headline: string; current_title: string; current_company: string;
    current_location: string; preferred_locations: string; total_years: string; current_salary: string; expected_salary: string;
    salary_currency: string; salary_period: "" | "year" | "month" | "hour"; notice_period_days: string; availability: string;
    summary: string; notes: string; skills: string;
};

function toForm(c: Candidate): ProfileForm {
    return {
        full_name: c.full_name, email: c.email ?? "", phone: c.phone ?? "", headline: c.headline, current_title: c.current_title,
        current_company: c.current_company, current_location: c.current_location, preferred_locations: c.preferred_locations.join(", "),
        total_years: c.total_experience_months !== null ? String(Math.round((c.total_experience_months / 12) * 10) / 10) : "",
        current_salary: c.current_salary?.toString() ?? "", expected_salary: c.expected_salary?.toString() ?? "",
        salary_currency: c.salary_currency ?? "", salary_period: c.salary_period ?? "", notice_period_days: c.notice_period_days?.toString() ?? "",
        availability: c.availability, summary: c.summary, notes: c.notes,
        skills: c.skills.filter((s) => s.category !== "soft" && s.category !== "language").map((s) => s.name).join(", "),
    };
}

const num = (value: string) => (value.trim() === "" ? null : Number(value));
const EMPTY_JOB: Experience = { company: "", title: "", employment_type: "", location: "", start_date: null, end_date: null, is_current: false, months: null, industry: "", responsibilities: [], achievements: [], skills: [] };
const EMPTY_EDU: Education = { degree: "", field_of_study: "", institution: "", start_year: null, end_year: null, grade: "" };

export default function CandidatePage() {
    const { user, loading: authLoading } = useAuth();
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const id = Number(params.id);

    const [candidate, setCandidate] = useState<Candidate | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [form, setForm] = useState<ProfileForm | null>(null);
    const [jobsOpen, setJobsOpen] = useState(false);
    const [jobs, setJobs] = useState<Experience[]>([]);
    const [eduOpen, setEduOpen] = useState(false);
    const [education, setEducation] = useState<Education[]>([]);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [resumeText, setResumeText] = useState<ResumeDetail | null>(null);

    const load = useCallback(async () => {
        try {
            setCandidate(await recruitmentApi.candidate(id));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not load the candidate.");
        }
    }, [id]);

    useEffect(() => {
        if (authLoading || !user || !Number.isFinite(id)) return;
        void load();
    }, [authLoading, user, id, load]);

    const save = async (body: CandidateUpdate, message = "Saved") => {
        setSaving(true);
        try {
            setCandidate(await recruitmentApi.updateCandidate(id, body));
            toast.success(message);
            return true;
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not save the candidate.");
            return false;
        } finally {
            setSaving(false);
        }
    };

    const saveProfile = async () => {
        if (!form || !candidate) return;
        const years = num(form.total_years);
        const existing = new Map(candidate.skills.map((s) => [s.name.toLowerCase(), s]));
        const typed = form.skills.split(",").map((s) => s.trim()).filter(Boolean);
        const kept = candidate.skills.filter((s) => s.category === "soft" || s.category === "language");
        const skills: Skill[] = [...typed.map((name) => existing.get(name.toLowerCase()) ?? { name, category: "technical" as const, months: null, last_used_year: null }), ...kept];
        const ok = await save({
            full_name: form.full_name.trim(), email: form.email.trim() || null, phone: form.phone.trim() || null, headline: form.headline.trim(),
            current_title: form.current_title.trim(), current_company: form.current_company.trim(), current_location: form.current_location.trim(),
            preferred_locations: form.preferred_locations.split(",").map((s) => s.trim()).filter(Boolean),
            total_experience_months: years === null || !Number.isFinite(years) ? null : Math.round(years * 12),
            current_salary: num(form.current_salary), expected_salary: num(form.expected_salary),
            salary_currency: form.salary_currency.trim().toUpperCase() || null, salary_period: form.salary_period || null,
            notice_period_days: num(form.notice_period_days), availability: form.availability.trim(), summary: form.summary.trim(), notes: form.notes,
            skills,
        }, "Profile saved");
        if (ok) setProfileOpen(false);
    };

    const saveJobs = async () => {
        const cleaned = jobs.filter((j) => j.company.trim() || j.title.trim()).map((j) => ({
            ...j,
            start_date: j.start_date || null,
            end_date: j.is_current ? null : j.end_date || null,
            responsibilities: j.responsibilities.map((r) => r.trim()).filter(Boolean),
            skills: j.skills.map((r) => r.trim()).filter(Boolean),
        }));
        if (await save({ experiences: cleaned }, "Work history saved")) setJobsOpen(false);
    };

    const saveEducation = async () => {
        if (await save({ education: education.filter((e) => e.degree.trim() || e.institution.trim()) }, "Education saved")) setEduOpen(false);
    };

    const remove = async () => {
        try {
            await recruitmentApi.deleteCandidate(id);
            toast.success("Candidate and their resume files deleted");
            router.push("/recruitment/candidates");
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not delete the candidate.");
        }
    };

    const openFile = async (resumeId: number) => {
        try {
            const { url } = await recruitmentApi.resumeFile(resumeId);
            window.open(url, "_blank", "noopener,noreferrer");
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not open the file.");
        }
    };

    const showText = async (resumeId: number) => {
        try {
            setResumeText(await recruitmentApi.resume(resumeId));
        } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not load the resume text.");
        }
    };

    if (error) {
        return <PageLayout title="Candidate"><p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground">{error}</p></PageLayout>;
    }
    if (!candidate) {
        return <PageLayout title="Candidate"><div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading…</div></PageLayout>;
    }

    const c = candidate;
    const set = (patch: Partial<ProfileForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
    const technical = c.skills.filter((s) => s.category !== "soft" && s.category !== "language");
    const soft = c.skills.filter((s) => s.category === "soft");

    return (
        <PageLayout
            title={c.full_name || "Name not found"}
            description={[c.current_title || c.headline, c.current_company].filter(Boolean).join(" at ") || undefined}
            actions={
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" className="border-border" asChild><Link href="/recruitment/candidates"><ArrowLeft className="mr-1 h-4 w-4" />All candidates</Link></Button>
                    <Select value={c.status} onValueChange={(value) => void save({ status: value as CandidateStatus }, "Status changed")}>
                        <SelectTrigger aria-label="Status" className="h-9 w-40 text-sm">
                            <span className="flex items-center gap-2">
                                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", candidateStatus(c.status).dot)} />
                                <SelectValue />
                            </span>
                        </SelectTrigger>
                        <SelectContent>{CANDIDATE_STATUSES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button onClick={() => { setForm(toForm(c)); setProfileOpen(true); }}><Pencil className="mr-1 h-4 w-4" />Edit profile</Button>
                </div>
            }
        >
            {c.needs_review && (
                <div className="rounded-md border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 text-warning" />Please check this profile against the resume</p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-6 text-secondary-foreground">{c.review_reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                        </div>
                        <Button size="sm" variant="outline" className="border-border" disabled={saving} onClick={() => void save({ needs_review: false }, "Marked as checked")}><CheckCircle2 className="mr-1 h-4 w-4" />Mark as checked</Button>
                    </div>
                </div>
            )}

            <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div className="space-y-6">
                    <Section title="Overview" icon={FileText}>
                        <div className="grid gap-4 sm:grid-cols-3">
                            <Fact label="Total experience" value={formatExperience(c.total_experience_months)} />
                            <Fact label="Current location" value={c.current_location} />
                            <Fact label="Preferred locations" value={c.preferred_locations.join(", ")} />
                            <Fact label="Current salary" value={money(c.current_salary, c.salary_currency, c.salary_period)} />
                            <Fact label="Expected salary" value={money(c.expected_salary, c.salary_currency, c.salary_period)} />
                            <Fact label="Notice period" value={c.notice_period_days !== null ? (c.notice_period_days === 0 ? "Immediate" : `${c.notice_period_days} days`) : ""} />
                            <Fact label="Industries" value={c.industries.join(", ")} />
                            <Fact label="Languages" value={c.languages.join(", ")} />
                            <Fact label="Availability" value={c.availability} />
                        </div>
                        {c.summary && <p className="mt-4 border-t border-border pt-4 text-sm leading-relaxed text-secondary-foreground">{c.summary}</p>}
                    </Section>

                    <Section title="Work history" icon={Briefcase} action={<Button size="sm" variant="ghost" onClick={() => { setJobs(c.experiences.length ? c.experiences : [EMPTY_JOB]); setJobsOpen(true); }}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>}>
                        {c.experiences.length === 0 ? <p className="text-sm text-muted-foreground">No jobs found in the resume.</p> : (
                            <ol className="space-y-5">
                                {c.experiences.map((job, i) => (
                                    <li key={i} className="border-l-2 border-primary/40 pl-4">
                                        <p className="font-medium text-foreground">{job.title || "Role not given"}</p>
                                        <p className="text-sm text-secondary-foreground">{[job.company, job.location, job.industry].filter(Boolean).join(" · ")}</p>
                                        <p className="text-xs text-muted-foreground">
                                            {job.start_date ? formatMonth(job.start_date) : "Start not given"} – {job.is_current ? "Present" : job.end_date ? formatMonth(job.end_date) : "End not given"}
                                            {job.months ? ` · ${formatExperience(job.months)}` : ""}
                                        </p>
                                        {job.responsibilities.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-secondary-foreground">{job.responsibilities.map((r, k) => <li key={k}>{r}</li>)}</ul>}
                                        {job.achievements.length > 0 && <ul className="mt-2 space-y-1 text-sm text-foreground">{job.achievements.map((a, k) => <li key={k}>★ {a}</li>)}</ul>}
                                        {job.skills.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{job.skills.map((s) => <span key={s} className="rounded-sm bg-raised px-1.5 py-0.5 text-xs text-secondary-foreground">{s}</span>)}</div>}
                                    </li>
                                ))}
                            </ol>
                        )}
                    </Section>

                    <Section title="Education" icon={GraduationCap} action={<Button size="sm" variant="ghost" onClick={() => { setEducation(c.education.length ? c.education : [EMPTY_EDU]); setEduOpen(true); }}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>}>
                        {c.education.length === 0 ? <p className="text-sm text-muted-foreground">No education found in the resume.</p> : (
                            <ul className="space-y-3">
                                {c.education.map((e, i) => (
                                    <li key={i}>
                                        <p className="font-medium text-foreground">{[e.degree, e.field_of_study].filter(Boolean).join(", ")}</p>
                                        <p className="text-sm text-secondary-foreground">{[e.institution, [e.start_year, e.end_year].filter(Boolean).join(" – "), e.grade].filter(Boolean).join(" · ")}</p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>

                    {c.certifications.length > 0 && (
                        <Section title="Certifications and achievements" icon={Award}>
                            <ul className="space-y-2 text-sm">
                                {c.certifications.map((item, i) => (
                                    <li key={i} className="text-foreground">{item.name}<span className="text-muted-foreground">{[item.issuer, item.year].filter(Boolean).length ? ` · ${[item.issuer, item.year].filter(Boolean).join(", ")}` : ""}{item.kind === "award" ? " · award" : ""}</span></li>
                                ))}
                            </ul>
                        </Section>
                    )}
                </div>

                <div className="space-y-6">
                    <Section title="Contact" icon={Phone}>
                        <div className="space-y-2 text-sm">
                            <p className="flex items-center gap-2 text-foreground"><Mail className="h-4 w-4 text-muted-foreground" />{c.email || <span className="text-muted-foreground">No email</span>}</p>
                            <p className="flex items-center gap-2 text-foreground"><Phone className="h-4 w-4 text-muted-foreground" />{c.phone || <span className="text-muted-foreground">No phone</span>}</p>
                            {c.current_location && <p className="flex items-center gap-2 text-foreground"><MapPin className="h-4 w-4 text-muted-foreground" />{c.current_location}</p>}
                            {c.links.map((link) => <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 truncate text-brand hover:underline"><ExternalLink className="h-4 w-4 shrink-0" />{link.replace(/^https?:\/\/(www\.)?/, "")}</a>)}
                        </div>
                    </Section>

                    <Section title="Skills" icon={CheckCircle2}>
                        {technical.length === 0 ? <p className="text-sm text-muted-foreground">No skills found.</p> : (
                            <ul className="space-y-1.5">
                                {technical.map((s) => (
                                    <li key={s.name} className="flex items-baseline justify-between gap-3 text-sm">
                                        <span className="text-foreground">{s.name}</span>
                                        <span className="shrink-0 text-xs text-muted-foreground">{[s.months ? formatExperience(s.months) : "", s.last_used_year ? `last ${s.last_used_year}` : ""].filter(Boolean).join(" · ")}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {soft.length > 0 && <p className="mt-3 border-t border-border pt-3 text-sm text-secondary-foreground">{soft.map((s) => s.name).join(", ")}</p>}
                    </Section>

                    <Section title="Resumes" icon={FileText}>
                        <ul className="space-y-3">
                            {c.resumes.map((r) => (
                                <li key={r.id} className="text-sm">
                                    <p className="truncate font-medium text-foreground">{r.filename}</p>
                                    <p className="text-xs text-muted-foreground">
                                        {RESUME_STATUS_LABELS[r.status]}{r.id === c.latest_resume_id ? " · used for this profile" : ""}{r.created_at ? ` · ${new Date(r.created_at).toLocaleDateString()}` : ""}
                                    </p>
                                    <div className="mt-1 flex gap-3 text-xs">
                                        <button type="button" className="text-brand hover:underline" onClick={() => void openFile(r.id)}>Open file</button>
                                        {r.status === "parsed" && <button type="button" className="text-brand hover:underline" onClick={() => void showText(r.id)}>Text the AI read</button>}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </Section>

                    {c.notes && <Section title="Recruiter notes" icon={Pencil}><p className="whitespace-pre-wrap text-sm text-secondary-foreground">{c.notes}</p></Section>}

                    <Button variant="outline" className="w-full border-destructive/40 text-destructive hover:bg-destructive/10" onClick={() => setDeleteOpen(true)}><Trash2 className="mr-1 h-4 w-4" />Delete candidate</Button>
                </div>
            </div>

            <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
                <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>Edit profile</DialogTitle>
                        <DialogDescription>Fields you change here are kept when a newer resume from this candidate arrives.</DialogDescription>
                    </DialogHeader>
                    {form && (
                        <div className="grid gap-4 sm:grid-cols-2">
                            {([
                                ["full_name", "Full name"], ["email", "Email"], ["phone", "Phone"], ["headline", "Headline"],
                                ["current_title", "Current job title"], ["current_company", "Current company"], ["current_location", "Current location"],
                                ["preferred_locations", "Preferred locations (comma separated)"], ["total_years", "Total experience (years)"],
                                ["notice_period_days", "Notice period (days)"], ["current_salary", "Current salary"], ["expected_salary", "Expected salary"],
                                ["salary_currency", "Salary currency (e.g. INR)"], ["availability", "Availability"],
                            ] as [keyof ProfileForm, string][]).map(([key, label]) => (
                                <div key={key} className="space-y-1.5">
                                    <Label htmlFor={`f-${key}`}>{label}</Label>
                                    <Input id={`f-${key}`} className={FIELD} value={form[key]} onChange={(e) => set({ [key]: e.target.value } as Partial<ProfileForm>)}
                                        inputMode={["total_years", "notice_period_days", "current_salary", "expected_salary"].includes(key) ? "decimal" : undefined} />
                                </div>
                            ))}
                            <div className="space-y-1.5">
                                <Label htmlFor="f-period">Salary is per</Label>
                                <Select value={form.salary_period || "none"} onValueChange={(value) => set({ salary_period: value === "none" ? "" : (value as ProfileForm["salary_period"]) })}>
                                    <SelectTrigger id="f-period" className={FIELD}><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">Not given</SelectItem>
                                        <SelectItem value="year">Year</SelectItem>
                                        <SelectItem value="month">Month</SelectItem>
                                        <SelectItem value="hour">Hour</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label htmlFor="f-skills">Skills (comma separated)</Label>
                                <Textarea id="f-skills" rows={3} className={AREA} value={form.skills} onChange={(e) => set({ skills: e.target.value })} />
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label htmlFor="f-summary">Summary</Label>
                                <Textarea id="f-summary" rows={3} className={AREA} value={form.summary} onChange={(e) => set({ summary: e.target.value })} />
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label htmlFor="f-notes">Recruiter notes</Label>
                                <Textarea id="f-notes" rows={3} className={AREA} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                            </div>
                        </div>
                    )}
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setProfileOpen(false)}>Cancel</Button>
                        <Button disabled={saving} onClick={() => void saveProfile()}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={jobsOpen} onOpenChange={setJobsOpen}>
                <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>Edit work history</DialogTitle>
                        <DialogDescription>Newest job first. Months of experience are worked out from the dates.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        {jobs.map((job, i) => {
                            const update = (patch: Partial<Experience>) => setJobs((all) => all.map((j, k) => (k === i ? { ...j, ...patch } : j)));
                            return (
                                <div key={i} className="space-y-3 rounded-md border border-border p-4">
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <Input aria-label="Job title" placeholder="Job title" className={FIELD} value={job.title} onChange={(e) => update({ title: e.target.value })} />
                                        <Input aria-label="Company" placeholder="Company" className={FIELD} value={job.company} onChange={(e) => update({ company: e.target.value })} />
                                        <div className="space-y-1"><Label htmlFor={`start-${i}`} className="text-xs">Started</Label><Input id={`start-${i}`} type="month" className={FIELD} value={job.start_date ?? ""} onChange={(e) => update({ start_date: e.target.value || null })} /></div>
                                        <div className="space-y-1"><Label htmlFor={`end-${i}`} className="text-xs">Ended</Label><Input id={`end-${i}`} type="month" disabled={job.is_current} className={FIELD} value={job.end_date ?? ""} onChange={(e) => update({ end_date: e.target.value || null })} /></div>
                                        <Input aria-label="Location" placeholder="Location" className={FIELD} value={job.location} onChange={(e) => update({ location: e.target.value })} />
                                        <Input aria-label="Industry" placeholder="Industry" className={FIELD} value={job.industry} onChange={(e) => update({ industry: e.target.value })} />
                                    </div>
                                    <label className="flex items-center gap-2 text-sm text-foreground"><Checkbox checked={job.is_current} onCheckedChange={(checked) => update({ is_current: checked === true })} />Works here now</label>
                                    <Textarea aria-label="Responsibilities, one per line" placeholder="Responsibilities, one per line" rows={4} className={AREA}
                                        value={job.responsibilities.join("\n")} onChange={(e) => update({ responsibilities: e.target.value.split("\n") })}
                                        onBlur={(e) => update({ responsibilities: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })} />
                                    <Input aria-label="Skills used, comma separated" placeholder="Skills used, comma separated" className={FIELD} value={job.skills.join(", ")}
                                        onChange={(e) => update({ skills: e.target.value.split(",").map((s) => s.trimStart()) })}
                                        onBlur={(e) => update({ skills: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
                                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setJobs((all) => all.filter((_, k) => k !== i))}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove job</Button>
                                </div>
                            );
                        })}
                        <Button variant="outline" className="border-border" onClick={() => setJobs((all) => [...all, EMPTY_JOB])}><Plus className="mr-1 h-4 w-4" />Add job</Button>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setJobsOpen(false)}>Cancel</Button>
                        <Button disabled={saving} onClick={() => void saveJobs()}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={eduOpen} onOpenChange={setEduOpen}>
                <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-2xl">
                    <DialogHeader>
                        <DialogTitle>Edit education</DialogTitle>
                        <DialogDescription>Degrees and diplomas, newest first.</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                        {education.map((item, i) => {
                            const update = (patch: Partial<Education>) => setEducation((all) => all.map((e, k) => (k === i ? { ...e, ...patch } : e)));
                            return (
                                <div key={i} className="grid gap-3 rounded-md border border-border p-4 sm:grid-cols-2">
                                    <Input aria-label="Degree" placeholder="Degree" className={FIELD} value={item.degree} onChange={(e) => update({ degree: e.target.value })} />
                                    <Input aria-label="Field of study" placeholder="Field of study" className={FIELD} value={item.field_of_study} onChange={(e) => update({ field_of_study: e.target.value })} />
                                    <Input aria-label="Institution" placeholder="Institution" className={cn(FIELD, "sm:col-span-2")} value={item.institution} onChange={(e) => update({ institution: e.target.value })} />
                                    <Input aria-label="Start year" placeholder="Start year" inputMode="numeric" className={FIELD} value={item.start_year ?? ""} onChange={(e) => update({ start_year: num(e.target.value.replace(/\D/g, "").slice(0, 4)) })} />
                                    <Input aria-label="End year" placeholder="End year" inputMode="numeric" className={FIELD} value={item.end_year ?? ""} onChange={(e) => update({ end_year: num(e.target.value.replace(/\D/g, "").slice(0, 4)) })} />
                                    <Input aria-label="Grade" placeholder="Grade" className={FIELD} value={item.grade} onChange={(e) => update({ grade: e.target.value })} />
                                    <Button size="sm" variant="ghost" className="justify-self-start text-destructive" onClick={() => setEducation((all) => all.filter((_, k) => k !== i))}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove</Button>
                                </div>
                            );
                        })}
                        <Button variant="outline" className="border-border" onClick={() => setEducation((all) => [...all, EMPTY_EDU])}><Plus className="mr-1 h-4 w-4" />Add education</Button>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setEduOpen(false)}>Cancel</Button>
                        <Button disabled={saving} onClick={() => void saveEducation()}>{saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
                <DialogContent className="border-border bg-card sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Delete {c.full_name || "this candidate"}?</DialogTitle>
                        <DialogDescription>Their profile and every resume file they sent are deleted for good. Use this when a candidate asks to be removed.</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" className="border-border" onClick={() => setDeleteOpen(false)}>Cancel</Button>
                        <Button variant="destructive" onClick={() => void remove()}>Delete</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={resumeText !== null} onOpenChange={(open) => !open && setResumeText(null)}>
                <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-3xl">
                    <DialogHeader>
                        <DialogTitle>{resumeText?.filename}</DialogTitle>
                        <DialogDescription>
                            The text read from the file{resumeText?.extraction.method ? ` (${resumeText.extraction.method}${resumeText.extraction.ocr_pages ? `, ${resumeText.extraction.ocr_pages} page(s) by OCR` : ""})` : ""}
                            {resumeText?.parser_model ? `, then structured by ${resumeText.parser_model}.` : "."}
                        </DialogDescription>
                    </DialogHeader>
                    <pre className="whitespace-pre-wrap rounded-md border border-border bg-raised p-4 text-xs leading-relaxed text-secondary-foreground">{resumeText?.extracted_text}</pre>
                </DialogContent>
            </Dialog>
        </PageLayout>
    );
}
