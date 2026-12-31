import { formDataBodySerializer } from "@/client/client";
import { client } from "@/client/client.gen";
import { detailFromError } from "@/lib/apiError";
import { request } from "@/lib/businessApi";

/** Typed wrappers for the recruitment API: resumes and the candidate database. */

export type ResumeStatus = "pending" | "processing" | "parsed" | "failed" | "duplicate";
export type CandidateStatus = "new" | "shortlisted" | "screening" | "interviewing" | "placed" | "rejected" | "archived";
export type SkillCategory = "technical" | "tool" | "domain" | "soft" | "language";

export type Resume = {
    id: number;
    candidate_id: number | null;
    filename: string;
    mime_type: string;
    file_size_bytes: number;
    source: string;
    status: ResumeStatus;
    error: string;
    duplicate_of_id: number | null;
    extraction: { method?: string; page_count?: number; ocr_pages?: number; char_count?: number; warnings?: string[] };
    parser_model: string;
    created_at: string | null;
    processed_at: string | null;
};

export type ResumeDetail = Resume & { extracted_text: string };

export type Experience = {
    company: string;
    title: string;
    employment_type: string;
    location: string;
    start_date: string | null;
    end_date: string | null;
    is_current: boolean;
    months: number | null;
    industry: string;
    responsibilities: string[];
    achievements: string[];
    skills: string[];
};

export type Education = {
    degree: string;
    field_of_study: string;
    institution: string;
    start_year: number | null;
    end_year: number | null;
    grade: string;
};

export type Certification = { kind: "certification" | "award"; name: string; issuer: string; year: number | null };
export type Skill = { name: string; category: SkillCategory; months: number | null; last_used_year: number | null };

export type CandidateSummary = {
    id: number;
    full_name: string;
    email: string | null;
    phone: string | null;
    headline: string;
    current_title: string;
    current_company: string;
    current_location: string;
    total_experience_months: number | null;
    status: CandidateStatus;
    source: string;
    needs_review: boolean;
    review_reasons: string[];
    top_skills: string[];
    created_at: string | null;
    updated_at: string | null;
};

export type Candidate = CandidateSummary & {
    links: string[];
    summary: string;
    preferred_locations: string[];
    industries: string[];
    languages: string[];
    current_salary: number | null;
    expected_salary: number | null;
    salary_currency: string | null;
    salary_period: "year" | "month" | "hour" | null;
    notice_period_days: number | null;
    availability: string;
    notes: string;
    field_sources: Record<string, string>;
    edited_fields: string[];
    latest_resume_id: number | null;
    experiences: Experience[];
    education: Education[];
    certifications: Certification[];
    skills: Skill[];
    resumes: Resume[];
};

export type CandidateUpdate = Partial<
    Pick<
        Candidate,
        | "full_name" | "email" | "phone" | "headline" | "summary" | "current_title" | "current_company"
        | "current_location" | "preferred_locations" | "total_experience_months" | "industries" | "languages"
        | "current_salary" | "expected_salary" | "salary_currency" | "salary_period" | "notice_period_days"
        | "availability" | "status" | "notes" | "needs_review" | "experiences" | "education" | "certifications" | "skills"
    >
>;

export type CandidateQuery = {
    search?: string;
    skill?: string[];
    min_years?: number;
    max_years?: number;
    location?: string;
    status?: CandidateStatus;
    needs_review?: boolean;
    limit?: number;
    offset?: number;
};

export type Capabilities = {
    docling: boolean;
    legacy_office: boolean;
    ocr: boolean;
    max_files: number;
    max_file_mb: number;
    extensions: string[];
};

export const CANDIDATE_STATUSES: { id: CandidateStatus; label: string; className: string; dot: string }[] = [
    { id: "new", label: "New", className: "border-primary/40 bg-primary/10 text-brand", dot: "bg-primary" },
    { id: "shortlisted", label: "Shortlisted", className: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400", dot: "bg-sky-400" },
    { id: "screening", label: "Screening", className: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400", dot: "bg-amber-400" },
    { id: "interviewing", label: "Interviewing", className: "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-400", dot: "bg-violet-400" },
    { id: "placed", label: "Placed", className: "border-success/30 bg-success/10 text-success", dot: "bg-success" },
    { id: "rejected", label: "Not a fit", className: "border-border bg-raised text-muted-foreground", dot: "bg-muted-foreground/60" },
    { id: "archived", label: "Archived", className: "border-border bg-raised text-muted-foreground", dot: "bg-muted-foreground/60" },
];

export function candidateStatus(status: string) {
    return CANDIDATE_STATUSES.find((s) => s.id === status) ?? CANDIDATE_STATUSES[0];
}

export const RESUME_STATUS_LABELS: Record<ResumeStatus, string> = {
    pending: "Waiting",
    processing: "Reading",
    parsed: "Added",
    failed: "Failed",
    duplicate: "Duplicate",
};

export function formatExperience(months: number | null | undefined): string {
    if (months === null || months === undefined) return "—";
    if (months < 12) return `${months} mo`;
    const years = Math.floor(months / 12);
    const rest = months % 12;
    return rest ? `${years} yr ${rest} mo` : `${years} yr`;
}

export function formatMonth(value: string | null): string {
    if (!value) return "";
    const [year, month] = value.split("-").map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
}

function compact(query: Record<string, unknown>) {
    return Object.fromEntries(
        Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0)),
    );
}

async function uploadResumes(files: File[]) {
    const response = await client.post<{ 201: { resumes: Resume[]; errors: { filename: string; error: string }[] } }, { 400: unknown; 422: unknown }>({
        ...formDataBodySerializer,
        url: "/api/v1/recruitment/resumes",
        body: { files },
        headers: { "Content-Type": null },
    });
    if (response.error) throw new Error(detailFromError(response.error, "Could not upload the resumes."));
    return response.data as { resumes: Resume[]; errors: { filename: string; error: string }[] };
}

export const recruitmentApi = {
    capabilities: () => request<Capabilities>("get", "/api/v1/recruitment/capabilities", "Could not load upload settings."),
    upload: uploadResumes,
    resumes: (query: { status?: ResumeStatus[]; candidate_id?: number; limit?: number } = {}) =>
        request<{ resumes: Resume[]; counts: Partial<Record<ResumeStatus, number>> }>("get", "/api/v1/recruitment/resumes", "Could not load resumes.", {
            query: compact(query),
        }),
    resume: (id: number) => request<ResumeDetail>("get", `/api/v1/recruitment/resumes/${id}`, "Could not load the resume."),
    resumeFile: (id: number) => request<{ url: string }>("get", `/api/v1/recruitment/resumes/${id}/file`, "Could not open the file."),
    retryResume: (id: number) => request<Resume>("post", `/api/v1/recruitment/resumes/${id}/retry`, "Could not retry the resume."),
    deleteResume: (id: number) => request<void>("delete", `/api/v1/recruitment/resumes/${id}`, "Could not delete the resume."),
    candidates: (query: CandidateQuery = {}) =>
        request<{ candidates: CandidateSummary[]; total: number }>("get", "/api/v1/recruitment/candidates", "Could not load candidates.", {
            query: compact(query),
        }),
    candidate: (id: number) => request<Candidate>("get", `/api/v1/recruitment/candidates/${id}`, "Could not load the candidate."),
    updateCandidate: (id: number, body: CandidateUpdate) =>
        request<Candidate>("patch", `/api/v1/recruitment/candidates/${id}`, "Could not save the candidate.", { body }),
    deleteCandidate: (id: number) => request<void>("delete", `/api/v1/recruitment/candidates/${id}`, "Could not delete the candidate."),
};
