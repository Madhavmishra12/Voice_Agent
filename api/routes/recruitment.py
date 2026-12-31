"""Recruitment: resume uploads and the candidate database."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from api.db import db_client
from api.db.models import UserModel
from api.services.auth.depends import get_user_with_selected_organization
from api.services.recruitment import extraction, pipeline

router = APIRouter(prefix="/recruitment", tags=["Recruitment"])
User = Annotated[UserModel, Depends(get_user_with_selected_organization)]

CandidateStatus = Literal[
    "new", "shortlisted", "screening", "interviewing", "placed", "rejected", "archived"
]
ResumeStatus = Literal["pending", "processing", "parsed", "failed", "duplicate"]


def _org(user: UserModel) -> int:
    if user.selected_organization_id is None:
        raise HTTPException(status_code=400, detail="Select a workspace first.")
    return user.selected_organization_id


# ---- Schemas ---------------------------------------------------------------


class ResumeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    candidate_id: int | None
    filename: str
    mime_type: str
    file_size_bytes: int
    source: str
    status: str
    error: str
    duplicate_of_id: int | None
    extraction: dict
    parser_model: str
    created_at: datetime | None
    processed_at: datetime | None


class ResumeDetailResponse(ResumeResponse):
    extracted_text: str


class UploadError(BaseModel):
    filename: str
    error: str


class UploadResponse(BaseModel):
    resumes: list[ResumeResponse]
    errors: list[UploadError]


class ResumeListResponse(BaseModel):
    resumes: list[ResumeResponse]
    counts: dict[str, int]


class CapabilitiesResponse(BaseModel):
    docling: bool
    legacy_office: bool
    ocr: bool
    max_files: int
    max_file_mb: int
    extensions: list[str]


class Experience(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    company: str = Field(default="", max_length=200)
    title: str = Field(default="", max_length=200)
    employment_type: str = Field(default="", max_length=40)
    location: str = Field(default="", max_length=200)
    start_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    end_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    is_current: bool = False
    months: int | None = None
    industry: str = Field(default="", max_length=120)
    responsibilities: list[str] = Field(default_factory=list, max_length=40)
    achievements: list[str] = Field(default_factory=list, max_length=30)
    skills: list[str] = Field(default_factory=list, max_length=60)


class Education(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    degree: str = Field(default="", max_length=200)
    field_of_study: str = Field(default="", max_length=200)
    institution: str = Field(default="", max_length=300)
    start_year: int | None = Field(default=None, ge=1950, le=2100)
    end_year: int | None = Field(default=None, ge=1950, le=2100)
    grade: str = Field(default="", max_length=60)


class Certification(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    kind: Literal["certification", "award"] = "certification"
    name: str = Field(min_length=1, max_length=300)
    issuer: str = Field(default="", max_length=200)
    year: int | None = Field(default=None, ge=1950, le=2100)


class Skill(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str = Field(min_length=1, max_length=120)
    category: Literal["technical", "tool", "domain", "soft", "language"] = "technical"
    months: int | None = Field(default=None, ge=0, le=720)
    last_used_year: int | None = Field(default=None, ge=1950, le=2100)


class CandidateSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    full_name: str
    email: str | None
    phone: str | None
    headline: str
    current_title: str
    current_company: str
    current_location: str
    total_experience_months: int | None
    status: str
    source: str
    needs_review: bool
    review_reasons: list[str]
    top_skills: list[str] = Field(default_factory=list)
    created_at: datetime | None
    updated_at: datetime | None


class CandidateListResponse(BaseModel):
    candidates: list[CandidateSummary]
    total: int


class CandidateDetail(CandidateSummary):
    links: list[str]
    summary: str
    preferred_locations: list[str]
    industries: list[str]
    languages: list[str]
    current_salary: float | None
    expected_salary: float | None
    salary_currency: str | None
    salary_period: str | None
    notice_period_days: int | None
    availability: str
    notes: str
    field_sources: dict
    edited_fields: list[str]
    latest_resume_id: int | None
    experiences: list[Experience]
    education: list[Education]
    certifications: list[Certification]
    skills: list[Skill]
    resumes: list[ResumeResponse]


class CandidateUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=200)
    email: str | None = Field(default=None, max_length=254)
    phone: str | None = Field(default=None, max_length=40)
    headline: str | None = Field(default=None, max_length=300)
    summary: str | None = Field(default=None, max_length=4000)
    current_title: str | None = Field(default=None, max_length=200)
    current_company: str | None = Field(default=None, max_length=200)
    current_location: str | None = Field(default=None, max_length=200)
    preferred_locations: list[str] | None = Field(default=None, max_length=20)
    total_experience_months: int | None = Field(default=None, ge=0, le=720)
    industries: list[str] | None = Field(default=None, max_length=20)
    languages: list[str] | None = Field(default=None, max_length=20)
    current_salary: float | None = Field(default=None, ge=0, le=1e10)
    expected_salary: float | None = Field(default=None, ge=0, le=1e10)
    salary_currency: str | None = Field(default=None, max_length=3)
    salary_period: Literal["year", "month", "hour"] | None = None
    notice_period_days: int | None = Field(default=None, ge=0, le=365)
    availability: str | None = Field(default=None, max_length=300)
    status: CandidateStatus | None = None
    notes: str | None = Field(default=None, max_length=10000)
    needs_review: bool | None = None
    experiences: list[Experience] | None = Field(default=None, max_length=60)
    education: list[Education] | None = Field(default=None, max_length=30)
    certifications: list[Certification] | None = Field(default=None, max_length=60)
    skills: list[Skill] | None = Field(default=None, max_length=200)


# ---- Resumes ---------------------------------------------------------------


@router.get("/capabilities", response_model=CapabilitiesResponse)
async def get_capabilities(user: User):
    _org(user)
    return {
        **extraction.capabilities(),
        "max_files": pipeline.MAX_FILES_PER_UPLOAD,
        "max_file_mb": pipeline.MAX_RESUME_BYTES // (1024 * 1024),
        "extensions": sorted(extraction.SUPPORTED_EXTENSIONS),
    }


@router.post("/resumes", response_model=UploadResponse, status_code=201)
async def upload_resumes(user: User, files: list[UploadFile] = File(...)):
    """Upload one or many resumes; each is parsed in the background."""
    organization_id = _org(user)
    if len(files) > pipeline.MAX_FILES_PER_UPLOAD:
        raise HTTPException(
            status_code=400,
            detail=f"Upload at most {pipeline.MAX_FILES_PER_UPLOAD} files at a time.",
        )
    source = "bulk_upload" if len(files) > 1 else "upload"
    stored, errors = [], []
    for upload in files:
        data = await upload.read(pipeline.MAX_RESUME_BYTES + 1)
        try:
            stored.append(
                await pipeline.store_uploaded_resume(
                    organization_id,
                    filename=upload.filename or "resume",
                    data=data,
                    uploaded_by=user.id,
                    source=source,
                )
            )
        except pipeline.ResumeUploadError as exc:
            errors.append({"filename": upload.filename or "resume", "error": str(exc)})
    return {"resumes": stored, "errors": errors}


@router.get("/resumes", response_model=ResumeListResponse)
async def list_resumes(
    user: User,
    status: list[ResumeStatus] | None = Query(default=None),
    candidate_id: int | None = None,
    limit: int = Query(default=100, ge=1, le=500),
):
    organization_id = _org(user)
    return {
        "resumes": await db_client.list_resumes(
            organization_id, statuses=status, candidate_id=candidate_id, limit=limit
        ),
        "counts": await db_client.resume_status_counts(organization_id),
    }


@router.get("/resumes/{resume_id}", response_model=ResumeDetailResponse)
async def get_resume(resume_id: int, user: User):
    resume = await db_client.get_resume(resume_id, _org(user))
    if resume is None:
        raise HTTPException(status_code=404, detail="Resume not found")
    return resume


@router.get("/resumes/{resume_id}/file")
async def get_resume_file(resume_id: int, user: User):
    """A short-lived link to view or download the original file."""
    from api.services.storage import storage_fs

    resume = await db_client.get_resume(resume_id, _org(user))
    if resume is None:
        raise HTTPException(status_code=404, detail="Resume not found")
    url = await storage_fs.aget_signed_url(
        resume.storage_key, expiration=600, force_inline=True
    )
    if not url:
        raise HTTPException(status_code=500, detail="Could not open the file.")
    return {"url": url}


@router.post("/resumes/{resume_id}/retry", response_model=ResumeResponse)
async def retry_resume(resume_id: int, user: User):
    resume = await db_client.get_resume(resume_id, _org(user))
    if resume is None:
        raise HTTPException(status_code=404, detail="Resume not found")
    if resume.status != "failed":
        raise HTTPException(
            status_code=409, detail="Only failed resumes can be retried."
        )
    return await pipeline.retry_resume(resume)


@router.delete("/resumes/{resume_id}", status_code=204)
async def delete_resume(resume_id: int, user: User):
    if not await pipeline.delete_resume(_org(user), resume_id):
        raise HTTPException(status_code=404, detail="Resume not found")
    return Response(status_code=204)


# ---- Candidates ------------------------------------------------------------


@router.get("/candidates", response_model=CandidateListResponse)
async def list_candidates(
    user: User,
    search: str | None = Query(default=None, max_length=100),
    skill: list[str] | None = Query(default=None, max_length=10),
    min_years: float | None = Query(default=None, ge=0, le=60),
    max_years: float | None = Query(default=None, ge=0, le=60),
    location: str | None = Query(default=None, max_length=100),
    status: CandidateStatus | None = None,
    needs_review: bool | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    from api.services.recruitment.normalize import normalize_skill

    candidates, total, skills = await db_client.list_candidates(
        _org(user),
        search=search.strip() if search and search.strip() else None,
        skills=[normalize_skill(s) for s in skill or [] if normalize_skill(s)],
        min_experience_months=round(min_years * 12) if min_years is not None else None,
        max_experience_months=round(max_years * 12) if max_years is not None else None,
        location=location.strip() if location and location.strip() else None,
        status=status,
        needs_review=needs_review,
        limit=limit,
        offset=offset,
    )
    items = []
    for candidate in candidates:
        summary = CandidateSummary.model_validate(candidate)
        summary.top_skills = skills.get(candidate.id, [])[:8]
        items.append(summary)
    return {"candidates": items, "total": total}


async def _detail(candidate, organization_id: int) -> CandidateDetail:
    sections = await db_client.get_candidate_sections(candidate.id, organization_id)
    resumes = await db_client.list_resumes(
        organization_id, candidate_id=candidate.id, limit=50
    )
    detail = CandidateDetail.model_validate(
        {
            **{c.name: getattr(candidate, c.name) for c in candidate.__table__.columns},
            "experiences": sections["experiences"],
            "education": sections["education"],
            "certifications": sections["certifications"],
            "skills": sections["skills"],
            "resumes": resumes,
            "top_skills": [
                s.name
                for s in sections["skills"]
                if s.category in {"technical", "tool", "domain"}
            ][:8],
        }
    )
    return detail


@router.get("/candidates/{candidate_id}", response_model=CandidateDetail)
async def get_candidate(candidate_id: int, user: User):
    organization_id = _org(user)
    candidate = await db_client.get_candidate(candidate_id, organization_id)
    if candidate is None:
        raise HTTPException(status_code=404, detail="Candidate not found")
    return await _detail(candidate, organization_id)


SECTION_FIELDS = ("experiences", "education", "certifications", "skills")
UNTRACKED_FIELDS = {"status", "notes", "needs_review"}


@router.patch("/candidates/{candidate_id}", response_model=CandidateDetail)
async def update_candidate(candidate_id: int, request: CandidateUpdate, user: User):
    """Correct a profile. Edited fields are kept when a newer resume arrives."""
    from api.services.recruitment.normalize import (
        months_between,
        normalize_email,
        normalize_phone,
        normalize_skill,
    )

    organization_id = _org(user)
    candidate = await db_client.get_candidate(candidate_id, organization_id)
    if candidate is None:
        raise HTTPException(status_code=404, detail="Candidate not found")

    values = request.model_dump(exclude_unset=True)
    sections: dict[str, list[dict]] = {}
    for name in SECTION_FIELDS:
        rows = values.pop(name, None)
        if rows is None:
            continue
        if name == "skills":
            seen, cleaned = set(), []
            for row in rows:
                key = normalize_skill(row["name"])
                if key and key not in seen:
                    seen.add(key)
                    cleaned.append({**row, "normalized": key})
            rows = cleaned
        if name == "experiences":
            rows = [
                {
                    **row,
                    "end_date": None if row["is_current"] else row["end_date"],
                    "months": months_between(
                        row["start_date"],
                        None if row["is_current"] else row["end_date"],
                    )
                    if row["start_date"] and (row["end_date"] or row["is_current"])
                    else None,
                }
                for row in rows
            ]
        sections[name] = [
            {**row, "position": i} if name in {"experiences", "education"} else row
            for i, row in enumerate(rows)
        ]

    if values.get("email"):
        email = normalize_email(values["email"])
        if email is None:
            raise HTTPException(
                status_code=422, detail="That email address is not valid."
            )
        values["email"] = email
    if values.get("phone"):
        phone = normalize_phone(values["phone"])
        if phone is None:
            raise HTTPException(
                status_code=422, detail="That phone number is not valid."
            )
        values["phone"] = phone
    if values.get("salary_currency"):
        values["salary_currency"] = values["salary_currency"].upper()
    for name in (
        "full_name",
        "headline",
        "summary",
        "current_title",
        "current_company",
        "current_location",
        "availability",
        "notes",
    ):
        if name in values and values[name] is None:
            values[name] = ""
    for name in ("preferred_locations", "industries", "languages"):
        if name in values:
            values[name] = [v.strip() for v in values[name] or [] if v and v.strip()]
    if values.get("needs_review") is False:
        values["review_reasons"] = []

    changed = [name for name in [*values, *sections] if name not in UNTRACKED_FIELDS]
    if changed:
        values["edited_fields"] = sorted(
            set(candidate.edited_fields or []) | set(changed)
        )
        values["field_sources"] = {
            **(candidate.field_sources or {}),
            **{name: f"recruiter:{user.id}" for name in changed},
        }
    updated = await db_client.update_candidate(
        candidate_id, organization_id, values, sections=sections
    )
    return await _detail(updated, organization_id)


@router.delete("/candidates/{candidate_id}", status_code=204)
async def delete_candidate(candidate_id: int, user: User):
    """Delete the candidate, their profile and every resume file they sent."""
    if not await pipeline.delete_candidate(_org(user), candidate_id):
        raise HTTPException(status_code=404, detail="Candidate not found")
    return Response(status_code=204)
