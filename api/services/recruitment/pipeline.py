"""Resume intake: store an uploaded file, then parse it into a candidate.

Upload (API request)  ->  file in object storage + resume row "pending"
Background job        ->  extract text -> duplicate check -> LLM parse
                          -> match an existing candidate by email/phone
                          -> create or update the candidate profile

Duplicates are caught twice: by the file's SHA-256 at upload, and by a hash of
the extracted text (the same resume saved as a new PDF) in the job. A new
resume from a known candidate (same email or phone) becomes their latest
version instead of a second candidate.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import random
import re
import tempfile
import uuid
from datetime import UTC, datetime
from typing import Any

from loguru import logger

from api.db import db_client
from api.db.models import CandidateModel, ResumeModel
from api.services.recruitment import extraction, normalize, parsing

MAX_RESUME_BYTES = 10 * 1024 * 1024
MAX_FILES_PER_UPLOAD = 50
# A resume waiting on the model's rate limit is re-queued at most this often
# (about 20 minutes at a one-minute limit) before it is marked failed.
MAX_RATE_LIMIT_WAITS = 15
RESUME_SOURCES = ("upload", "bulk_upload", "email", "portal", "integration")

# Fields a resume rarely holds: a resume never blanks a value someone gave.
KEEP_IF_RESUME_EMPTY = {
    "email",
    "phone",
    "current_location",
    "preferred_locations",
    "current_salary",
    "expected_salary",
    "salary_currency",
    "salary_period",
    "notice_period_days",
    "availability",
    "languages",
}
PROFILE_FIELDS = (
    "full_name",
    "email",
    "phone",
    "links",
    "headline",
    "summary",
    "current_title",
    "current_company",
    "current_location",
    "preferred_locations",
    "total_experience_months",
    "industries",
    "languages",
    "current_salary",
    "expected_salary",
    "salary_currency",
    "salary_period",
    "notice_period_days",
    "availability",
)
SECTION_NAMES = ("experiences", "education", "certifications", "skills")


class ResumeUploadError(ValueError):
    """The upload is refused; the message is shown to the user."""


def safe_filename(filename: str) -> str:
    name = os.path.basename(filename or "resume").strip() or "resume"
    stem, ext = os.path.splitext(name)
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "_", stem).strip(" .") or "resume"
    return f"{stem[:120]}{ext.lower()[:10]}"


def _empty(value: Any) -> bool:
    return value is None or value == "" or value == [] or value == {}


async def store_uploaded_resume(
    organization_id: int,
    *,
    filename: str,
    data: bytes,
    uploaded_by: int | None,
    source: str = "upload",
    enqueue: bool = True,
) -> ResumeModel:
    """Save one uploaded resume and queue it for parsing.

    An exact copy of a resume already in the database is recorded as a
    duplicate and not stored or parsed again.
    """
    from api.services.storage import storage_fs

    name = safe_filename(filename)
    if not extraction.is_supported(name):
        raise ResumeUploadError(
            f"{name}: this file type is not supported. Upload PDF, Word, RTF, ODT, "
            "text or an image."
        )
    if not data:
        raise ResumeUploadError(f"{name}: the file is empty.")
    if len(data) > MAX_RESUME_BYTES:
        raise ResumeUploadError(
            f"{name}: the file is larger than {MAX_RESUME_BYTES // (1024 * 1024)} MB."
        )
    source = source if source in RESUME_SOURCES else "upload"
    file_hash = hashlib.sha256(data).hexdigest()

    existing = await db_client.find_resume_by_hash(organization_id, file_hash=file_hash)
    if existing is not None:
        return await db_client.create_resume(
            organization_id,
            {
                "filename": name,
                "storage_key": existing.storage_key,
                "file_size_bytes": len(data),
                "file_hash": file_hash,
                "source": source,
                "status": "duplicate",
                "duplicate_of_id": existing.id,
                "candidate_id": existing.candidate_id,
                "error": f"Same file as '{existing.filename}', already in the database.",
                "uploaded_by": uploaded_by,
                "processed_at": datetime.now(UTC),
            },
        )

    storage_key = f"recruitment/{organization_id}/{uuid.uuid4().hex}/{name}"
    if not await storage_fs.acreate_file_from_bytes(storage_key, data):
        raise ResumeUploadError(f"{name}: the file could not be stored. Try again.")
    resume = await db_client.create_resume(
        organization_id,
        {
            "filename": name,
            "storage_key": storage_key,
            "mime_type": _mime_type(name),
            "file_size_bytes": len(data),
            "file_hash": file_hash,
            "source": source,
            "status": "pending",
            "uploaded_by": uploaded_by,
        },
    )
    if enqueue:
        await enqueue_resume(resume)
    return resume


def _mime_type(name: str) -> str:
    return {
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".doc": "application/msword",
        ".rtf": "application/rtf",
        ".odt": "application/vnd.oasis.opendocument.text",
        ".txt": "text/plain",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".tif": "image/tiff",
        ".tiff": "image/tiff",
        ".webp": "image/webp",
    }.get(extraction.extension_of(name), "application/octet-stream")


async def enqueue_resume(resume: ResumeModel, *, defer_seconds: float = 0) -> None:
    from api.tasks.arq import enqueue_job
    from api.tasks.function_names import FunctionNames

    options: dict[str, Any] = {
        "_job_id": f"resume-{resume.id}-{int(datetime.now(UTC).timestamp())}"
    }
    if defer_seconds > 0:
        options["_defer_by"] = defer_seconds
    await enqueue_job(
        FunctionNames.PROCESS_RESUME, resume.id, resume.organization_id, **options
    )


async def retry_resume(resume: ResumeModel) -> ResumeModel:
    updated = await db_client.update_resume(
        resume.id, resume.organization_id, {"status": "pending", "error": ""}
    )
    await enqueue_resume(updated)
    return updated


def merge_candidate_values(
    existing: CandidateModel | None,
    profile: dict[str, Any],
    resume_id: int,
) -> dict[str, Any]:
    """Values to write on the candidate from a newly parsed resume.

    A field a recruiter edited is never overwritten, and fields resumes
    rarely hold keep their old value when this resume leaves them empty.
    """
    edited = set(existing.edited_fields or []) if existing is not None else set()
    sources = dict(existing.field_sources or {}) if existing is not None else {}
    values: dict[str, Any] = {}
    for name in PROFILE_FIELDS:
        new = profile.get(name)
        if name in edited:
            continue
        if existing is not None and _empty(new) and name in KEEP_IF_RESUME_EMPTY:
            continue
        values[name] = new
        if not _empty(new):
            sources[name] = f"resume:{resume_id}"
    for name in ("links", "preferred_locations", "industries", "languages"):
        if name in values and values[name] is None:
            values[name] = []
    for name in (
        "full_name",
        "headline",
        "summary",
        "current_title",
        "current_company",
        "current_location",
        "availability",
    ):
        if name in values and values[name] is None:
            values[name] = ""
    values["field_sources"] = sources
    return values


async def process_resume(organization_id: int, resume_id: int) -> ResumeModel | None:
    """Parse one stored resume into a candidate profile. Never raises."""
    from api.services.storage import storage_fs

    resume = await db_client.get_resume(resume_id, organization_id)
    if resume is None:
        logger.warning(f"Resume {resume_id} not found for org {organization_id}")
        return None
    if resume.status not in {"pending", "processing", "failed"}:
        return resume

    await db_client.update_resume(
        resume_id, organization_id, {"status": "processing", "error": ""}
    )
    temp_path = None
    try:
        suffix = extraction.extension_of(resume.filename) or ".bin"
        handle = tempfile.NamedTemporaryFile(delete=False, suffix=suffix)
        temp_path = handle.name
        handle.close()
        if not await storage_fs.adownload_file(resume.storage_key, temp_path):
            raise extraction.ResumeExtractionError(
                "The stored file could not be read. Upload it again."
            )

        result = await asyncio.to_thread(
            extraction.extract_resume_text, temp_path, resume.filename
        )
        text_hash = normalize.text_fingerprint(result.text)
        duplicate = await db_client.find_resume_by_hash(
            organization_id, text_hash=text_hash, exclude_id=resume_id
        )
        if duplicate is not None and duplicate.status == "parsed":
            return await db_client.update_resume(
                resume_id,
                organization_id,
                {
                    "status": "duplicate",
                    "duplicate_of_id": duplicate.id,
                    "candidate_id": duplicate.candidate_id,
                    "text_hash": text_hash,
                    "extraction": result.as_dict(),
                    "error": f"Same content as '{duplicate.filename}', already in the database.",
                    "processed_at": datetime.now(UTC),
                },
            )

        data, model_name = await parsing.ask_model(organization_id, result.text)
        parsed = parsing.build_profile(data, result.text)
        profile = parsed.profile

        existing = await db_client.find_candidate_by_contact(
            organization_id,
            emails=[
                e for e in [profile.get("email"), *profile.get("extra_emails", [])] if e
            ],
            phones=[
                p for p in [profile.get("phone"), *profile.get("extra_phones", [])] if p
            ],
        )
        candidate_values = merge_candidate_values(existing, profile, resume_id)
        candidate_values["needs_review"] = bool(parsed.review_reasons)
        candidate_values["review_reasons"] = parsed.review_reasons
        if existing is None:
            candidate_values["source"] = resume.source
        edited = set(existing.edited_fields or []) if existing is not None else set()
        sections = {
            "experiences": parsed.experiences,
            "education": parsed.education,
            "certifications": parsed.certifications,
            "skills": parsed.skills,
        }
        sections = {name: rows for name, rows in sections.items() if name not in edited}

        await db_client.save_parsed_resume(
            organization_id,
            resume_id,
            candidate_id=existing.id if existing is not None else None,
            candidate_values=candidate_values,
            sections=sections,
            resume_values={
                "status": "parsed",
                "error": "",
                "text_hash": text_hash,
                "extracted_text": result.text,
                "extraction": result.as_dict(),
                "parsed": parsed.raw,
                "parser_model": model_name[:120],
                "processed_at": datetime.now(UTC),
            },
        )
        logger.info(
            f"Parsed resume {resume_id} for org {organization_id} "
            f"({result.method}, {len(parsed.experiences)} jobs, "
            f"{'updated' if existing else 'new'} candidate)"
        )
        return await db_client.get_resume(resume_id, organization_id)
    except parsing.ResumeRateLimited as exc:
        waits = int((resume.extraction or {}).get("rate_limit_waits", 0)) + 1
        if waits > MAX_RATE_LIMIT_WAITS:
            return await db_client.update_resume(
                resume_id,
                organization_id,
                {
                    "status": "failed",
                    "error": "The AI model's usage limit stayed full for too long. "
                    "Retry later, or use an API key with a higher limit.",
                    "processed_at": datetime.now(UTC),
                },
            )
        # Spread waiting resumes out so they do not all hit the limit together.
        delay = exc.retry_after + random.uniform(0, 30) + 12 * (waits - 1)
        updated = await db_client.update_resume(
            resume_id,
            organization_id,
            {
                "status": "pending",
                "error": str(exc),
                "extraction": {**(resume.extraction or {}), "rate_limit_waits": waits},
            },
        )
        logger.info(
            f"Resume {resume_id} waits {delay:.0f}s for the model's rate limit ({waits})"
        )
        await enqueue_resume(updated, defer_seconds=delay)
        return updated
    except (extraction.ResumeExtractionError, parsing.ResumeParsingError) as exc:
        logger.info(f"Resume {resume_id} could not be parsed: {exc}")
        return await db_client.update_resume(
            resume_id,
            organization_id,
            {
                "status": "failed",
                "error": str(exc)[:1000],
                "processed_at": datetime.now(UTC),
            },
        )
    except Exception as exc:
        logger.exception(f"Unexpected error parsing resume {resume_id}: {exc}")
        return await db_client.update_resume(
            resume_id,
            organization_id,
            {
                "status": "failed",
                "error": "Something went wrong while reading this resume. Retry it.",
                "processed_at": datetime.now(UTC),
            },
        )
    finally:
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)


async def delete_candidate(organization_id: int, candidate_id: int) -> bool:
    """Delete a candidate, their profile and their resume files."""
    from api.services.storage import storage_fs

    storage_keys = await db_client.delete_candidate(candidate_id, organization_id)
    if storage_keys is None:
        return False
    for key in set(storage_keys):
        if not await storage_fs.adelete_file(key):
            logger.warning(f"Could not delete resume file {key}")
    return True


async def delete_resume(organization_id: int, resume_id: int) -> bool:
    """Delete one resume; its file goes too unless another resume row shares it."""
    from api.services.storage import storage_fs

    resume = await db_client.delete_resume(resume_id, organization_id)
    if resume is None:
        return False
    if not await db_client.storage_key_in_use(organization_id, resume.storage_key):
        await storage_fs.adelete_file(resume.storage_key)
    return True
