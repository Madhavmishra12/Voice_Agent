"""Read a resume's text into a structured profile with the organization's LLM.

The model fills a fixed JSON schema. Its answer is then checked in code:
contacts come from the text itself, dates are normalized, experience is
computed from the job dates, and companies, titles and institutions the model
gives that are not in the resume are flagged for review rather than trusted.
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from loguru import logger

from api.services.gen_ai.json_parser import parse_llm_json
from api.services.recruitment import normalize

MAX_RESUME_CHARS_FOR_MODEL = 24_000
MAX_OUTPUT_TOKENS = 6000
MODEL_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 4

_STR = {"type": "string"}
_STR_LIST = {"type": "array", "items": {"type": "string"}}
_NUM_OR_NULL = {"type": ["number", "null"]}
_INT_OR_NULL = {"type": ["integer", "null"]}


def _obj(properties: dict) -> dict:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


_MONEY = _obj(
    {
        "amount": _NUM_OR_NULL,
        "currency": _STR,
        "period": {"type": "string", "enum": ["year", "month", "hour", ""]},
    }
)

RESUME_SCHEMA = _obj(
    {
        "full_name": _STR,
        "emails": _STR_LIST,
        "phones": _STR_LIST,
        "headline": _STR,
        "summary": _STR,
        "current_location": _STR,
        "preferred_locations": _STR_LIST,
        "stated_total_experience_years": _NUM_OR_NULL,
        "experiences": {
            "type": "array",
            "items": _obj(
                {
                    "company": _STR,
                    "title": _STR,
                    "employment_type": _STR,
                    "location": _STR,
                    "start": _STR,
                    "end": _STR,
                    "is_current": {"type": "boolean"},
                    "stated_duration_months": _INT_OR_NULL,
                    "industry": _STR,
                    "responsibilities": _STR_LIST,
                    "achievements": _STR_LIST,
                    "skills": _STR_LIST,
                }
            ),
        },
        "education": {
            "type": "array",
            "items": _obj(
                {
                    "degree": _STR,
                    "field_of_study": _STR,
                    "institution": _STR,
                    "start_year": _INT_OR_NULL,
                    "end_year": _INT_OR_NULL,
                    "grade": _STR,
                }
            ),
        },
        "certifications": {
            "type": "array",
            "items": _obj({"name": _STR, "issuer": _STR, "year": _INT_OR_NULL}),
        },
        "awards": {
            "type": "array",
            "items": _obj({"name": _STR, "issuer": _STR, "year": _INT_OR_NULL}),
        },
        "skills": {
            "type": "array",
            "items": _obj(
                {
                    "name": _STR,
                    "category": {
                        "type": "string",
                        "enum": ["technical", "tool", "domain", "soft", "language"],
                    },
                }
            ),
        },
        "industries": _STR_LIST,
        "languages": _STR_LIST,
        "current_salary": _MONEY,
        "expected_salary": _MONEY,
        "notice_period_days": _INT_OR_NULL,
        "availability": _STR,
    }
)

SYSTEM_PROMPT = """You read resumes (CVs) and return the candidate's details as JSON that follows the given schema exactly.

Rules:
- Copy facts only from the resume. Never guess or invent. Use "" or [] or null when the resume does not say.
- experiences: one entry per job, newest first. Keep the company and job title as written. "start" and "end" are "YYYY-MM" (use "YYYY-01" when only the year is given); "end" is "" and is_current is true for a current job. stated_duration_months: only when the resume gives a length instead of dates (e.g. "2.5 years in a CA firm" is 30), else null. Put each responsibility as a short separate item, using the resume's own wording. "skills" lists the skills used in that job. "industry" is the employer's industry (e.g. "IT services", "Banking", "Healthcare") only if clear.
- skills: every distinct skill in the whole resume, once each. category: technical (languages, frameworks, methods), tool (software products), domain (business knowledge such as "payroll" or "underwriting"), soft (communication, leadership), language (spoken languages).
- education: degrees and diplomas, newest first. certifications: professional certificates. awards: awards, honours and notable achievements not tied to one job.
- preferred_locations, current/expected salary, notice period and availability: only when the resume states them. notice_period_days: convert "2 months" to 60, "immediate" to 0.
- stated_total_experience_years: only if the resume states a number such as "8+ years".
- headline: the candidate's own one-line title if present, else their current job title. summary: at most 3 sentences from the resume's profile/summary section, else "".
Return only the JSON object."""


@dataclass
class ParsedResume:
    profile: dict[str, Any]
    experiences: list[dict[str, Any]]
    education: list[dict[str, Any]]
    certifications: list[dict[str, Any]]
    skills: list[dict[str, Any]]
    review_reasons: list[str] = field(default_factory=list)
    raw: dict[str, Any] = field(default_factory=dict)


def _is_transient(exc: Exception) -> bool:
    """Server errors, rate limits and timeouts are worth retrying; bad keys are not."""
    name = type(exc).__name__.lower()
    status = _status(exc)
    if status is not None:
        return status >= 500
    return any(
        word in name
        for word in (
            "server",
            "timeout",
            "rate",
            "unavailable",
            "connection",
            "overloaded",
        )
    )


def _status(exc: Exception) -> int | None:
    status = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    return status if isinstance(status, int) else None


def is_rate_limit(exc: Exception) -> bool:
    text = f"{type(exc).__name__} {exc}".lower()
    return _status(exc) == 429 or "resource_exhausted" in text or "rate limit" in text


def retry_after_seconds(exc: Exception, default: int = 60) -> int:
    """The wait the provider asks for (Gemini: retryDelay '54s'; others: Retry-After)."""
    text = str(exc)
    match = re.search(
        r"retry[_ ]?delay['\"]?\s*[:=]\s*['\"]?(\d+(?:\.\d+)?)s", text, re.I
    ) or re.search(r"retry[- ]after['\"]?\s*[:=]\s*['\"]?(\d+)", text, re.IGNORECASE)
    seconds = float(match.group(1)) if match else default
    return int(min(max(seconds, 5), 600))


class ResumeRateLimited(RuntimeError):
    """The model provider's quota is used up for now; try again after a wait."""

    def __init__(self, retry_after: int, detail: str):
        super().__init__(detail)
        self.retry_after = retry_after


class ResumeParsingError(RuntimeError):
    """The model could not be reached or did not return a usable profile."""


async def ask_model(organization_id: int, resume_text: str) -> tuple[dict, str]:
    """Return (model JSON, model name) from the organization's configured LLM."""
    from pipecat.processors.aggregators.llm_context import LLMContext

    from api.services.configuration.ai_model_configuration import (
        get_resolved_ai_model_configuration,
    )
    from api.services.pipecat.service_factory import create_llm_service

    resolved = await get_resolved_ai_model_configuration(
        organization_id=organization_id
    )
    llm_config = resolved.effective.llm
    if (
        llm_config is None
        or not getattr(llm_config, "api_key", None)
        and not getattr(llm_config, "base_url", None)
    ):
        raise ResumeParsingError(
            "No AI model is set up. Add one under Model Configurations > LLM, "
            "then retry this resume."
        )
    llm = create_llm_service(
        resolved.effective, usage_context="resume_parsing", spoken_output=False
    )
    context = LLMContext()
    context.set_messages(
        [
            {
                "role": "user",
                "content": "Resume text:\n\n"
                + resume_text[:MAX_RESUME_CHARS_FOR_MODEL],
            }
        ]
    )
    reply = None
    for attempt in range(1, MODEL_ATTEMPTS + 1):
        try:
            reply = await llm.run_inference(
                context,
                max_tokens=MAX_OUTPUT_TOKENS,
                system_instruction=SYSTEM_PROMPT,
                response_schema=RESUME_SCHEMA,
            )
            break
        except Exception as exc:
            logger.warning(
                f"Resume parsing model call failed (attempt {attempt}/{MODEL_ATTEMPTS}): "
                f"{type(exc).__name__}: {str(exc)[:300]}"
            )
            if is_rate_limit(exc):
                # Waiting a few seconds does not help a per-minute quota: hand the
                # resume back to the queue to run after the wait the provider asks.
                free_tier = (
                    "free_tier" in str(exc).lower() or "freetier" in str(exc).lower()
                )
                raise ResumeRateLimited(
                    retry_after_seconds(exc),
                    "Waiting for the AI model's usage limit"
                    + (
                        " (your API key is on the provider's free tier)"
                        if free_tier
                        else ""
                    )
                    + "; it will be retried automatically.",
                ) from exc
            if attempt == MODEL_ATTEMPTS or not _is_transient(exc):
                raise ResumeParsingError(
                    f"The AI model could not read this resume ({type(exc).__name__}). "
                    "Retry it in a minute."
                ) from exc
            await asyncio.sleep(RETRY_DELAY_SECONDS * attempt)
    try:
        data = parse_llm_json(reply or "", raise_on_error=True)
    except ValueError as exc:
        raise ResumeParsingError("The AI model returned an unreadable answer.") from exc
    if not isinstance(data, dict):
        raise ResumeParsingError("The AI model returned an unreadable answer.")
    return data, str(getattr(llm_config, "model", "") or "")


def _text(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def _texts(values: Any, limit: int, max_items: int = 40) -> list[str]:
    if not isinstance(values, list):
        return []
    out: list[str] = []
    for value in values:
        item = _text(value, limit)
        if item and item not in out:
            out.append(item)
    return out[:max_items]


def _int(value: Any, low: int, high: int) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        return None
    return number if low <= number <= high else None


def _money(value: Any) -> tuple[float | None, str | None, str | None]:
    if not isinstance(value, dict):
        return None, None, None
    amount = value.get("amount")
    if isinstance(amount, bool) or not isinstance(amount, (int, float)) or amount <= 0:
        return None, None, None
    currency = _text(value.get("currency"), 3).upper() or None
    period = (
        value.get("period")
        if value.get("period") in {"year", "month", "hour"}
        else None
    )
    return float(amount), currency, period


def build_profile(
    data: dict[str, Any], resume_text: str, today: date | None = None
) -> ParsedResume:
    """Clean the model's JSON into table rows and list what needs a human check."""
    today = today or date.today()
    reasons: list[str] = []

    # Contacts: trust only what is in the text.
    emails = normalize.find_emails(resume_text)
    phones = normalize.find_phones(resume_text)
    for raw in data.get("emails") or []:
        email = normalize.normalize_email(str(raw))
        if email and email not in emails and email.split("@")[0] in resume_text.lower():
            emails.append(email)
    for raw in data.get("phones") or []:
        phone = normalize.normalize_phone(str(raw))
        if (
            phone
            and phone not in phones
            and phone[-8:] in "".join(ch for ch in resume_text if ch.isdigit())
        ):
            phones.append(phone)

    experiences: list[dict[str, Any]] = []
    for index, job in enumerate(data.get("experiences") or []):
        if not isinstance(job, dict):
            continue
        company = _text(job.get("company"), 200)
        title = _text(job.get("title"), 200)
        if not company and not title:
            continue
        is_current = bool(job.get("is_current"))
        start = normalize.normalize_month(job.get("start"), today)
        end = None if is_current else normalize.normalize_month(job.get("end"), today)
        if (
            not is_current
            and not end
            and str(job.get("end") or "").strip().lower() in normalize.PRESENT_WORDS
        ):
            is_current = True
        if start and end and end < start:
            start, end = end, start
            reasons.append(
                f"Dates looked reversed for {title or company}; please check."
            )
        for label, value in (("Company", company), ("Job title", title)):
            if value and not normalize.appears_in(value, resume_text):
                reasons.append(
                    f"{label} '{value}' was not found word for word in the resume."
                )
        experiences.append(
            {
                "position": index,
                "company": company,
                "title": title,
                "employment_type": _text(job.get("employment_type"), 40),
                "location": _text(job.get("location"), 200),
                "start_date": start,
                "end_date": end,
                "is_current": is_current,
                "months": normalize.months_between(start, end, today)
                if (start and (end or is_current))
                else _int(job.get("stated_duration_months"), 1, 720),
                "industry": _text(job.get("industry"), 120),
                "responsibilities": _texts(job.get("responsibilities"), 600, 30),
                "achievements": _texts(job.get("achievements"), 600, 20),
                "skills": _texts(job.get("skills"), 120, 40),
            }
        )

    total_months = normalize.total_experience_months(
        [
            (job["start_date"], job["end_date"])
            for job in experiences
            if job["start_date"] and (job["end_date"] or job["is_current"])
        ],
        today,
    )
    # Jobs given as a length ("2.5 years in a CA firm") instead of dates.
    undated = [job for job in experiences if not job["start_date"]]
    undated_months = sum(job["months"] or 0 for job in undated)
    if undated_months:
        total_months = (total_months or 0) + undated_months
    stated_years = data.get("stated_total_experience_years")
    if (
        isinstance(stated_years, (int, float))
        and not isinstance(stated_years, bool)
        and 0 < stated_years < 60
    ):
        if total_months is None:
            total_months = int(round(stated_years * 12))
        elif abs(total_months - stated_years * 12) > 18:
            reasons.append(
                f"The resume states about {stated_years:g} years of experience, "
                f"but the job dates add up to {total_months / 12:.1f} years."
            )
    if any(not job["months"] for job in undated):
        reasons.append(
            "Some jobs have no dates or length, so total experience may be low."
        )
    elif undated:
        reasons.append(
            "Some jobs give only a length, not dates; experience is based on those lengths."
        )

    education = []
    for index, item in enumerate(data.get("education") or []):
        if not isinstance(item, dict):
            continue
        degree = _text(item.get("degree"), 200)
        institution = _text(item.get("institution"), 300)
        if not degree and not institution:
            continue
        if institution and not normalize.appears_in(institution, resume_text):
            reasons.append(
                f"Institution '{institution}' was not found word for word in the resume."
            )
        education.append(
            {
                "position": index,
                "degree": degree,
                "field_of_study": _text(item.get("field_of_study"), 200),
                "institution": institution,
                "start_year": _int(item.get("start_year"), 1950, today.year + 6),
                "end_year": _int(item.get("end_year"), 1950, today.year + 6),
                "grade": _text(item.get("grade"), 60),
            }
        )

    certifications = []
    for kind in ("certifications", "awards"):
        for item in data.get(kind) or []:
            if isinstance(item, dict) and _text(item.get("name"), 300):
                certifications.append(
                    {
                        "kind": "certification"
                        if kind == "certifications"
                        else "award",
                        "name": _text(item.get("name"), 300),
                        "issuer": _text(item.get("issuer"), 200),
                        "year": _int(item.get("year"), 1950, today.year + 1),
                    }
                )

    # Skills: one row per normalized name, with months from the jobs using it.
    skills: dict[str, dict[str, Any]] = {}
    for item in data.get("skills") or []:
        if isinstance(item, dict):
            name, category = _text(item.get("name"), 120), item.get("category")
        else:
            name, category = _text(item, 120), "technical"
        key = normalize.normalize_skill(name)
        if key and key not in skills:
            skills[key] = {
                "name": name,
                "normalized": key,
                "category": category
                if category in {"technical", "tool", "domain", "soft", "language"}
                else "technical",
                "months": None,
                "last_used_year": None,
            }
    for job in experiences:
        end_year = (
            int(job["end_date"][:4])
            if job["end_date"]
            else (today.year if job["is_current"] else None)
        )
        for name in job["skills"]:
            key = normalize.normalize_skill(name)
            if not key:
                continue
            entry = skills.setdefault(
                key,
                {
                    "name": name,
                    "normalized": key,
                    "category": "technical",
                    "months": None,
                    "last_used_year": None,
                },
            )
            if job["months"]:
                entry["months"] = (entry["months"] or 0) + job["months"]
            if end_year and (entry["last_used_year"] or 0) < end_year:
                entry["last_used_year"] = end_year

    current_salary, current_currency, current_period = _money(
        data.get("current_salary")
    )
    expected_salary, expected_currency, expected_period = _money(
        data.get("expected_salary")
    )
    current_job = next((job for job in experiences if job["is_current"]), None)

    full_name = _text(data.get("full_name"), 200)
    if full_name.isupper() or full_name.islower():
        full_name = normalize.tidy_name(full_name)
    if not full_name:
        reasons.append("No candidate name was found.")
    if not emails and not phones:
        reasons.append("No email address or phone number was found.")

    profile = {
        "full_name": full_name,
        "email": emails[0] if emails else None,
        "phone": phones[0] if phones else None,
        "links": normalize.find_links(resume_text)[:10],
        "headline": _text(data.get("headline"), 300),
        "summary": _text(data.get("summary"), 2000),
        "current_title": current_job["title"] if current_job else "",
        "current_company": current_job["company"] if current_job else "",
        "current_location": _text(data.get("current_location"), 200),
        "preferred_locations": _texts(data.get("preferred_locations"), 200, 10),
        "total_experience_months": total_months,
        "industries": _texts(data.get("industries"), 120, 10)
        or list(
            dict.fromkeys(job["industry"] for job in experiences if job["industry"])
        )[:10],
        "languages": _texts(data.get("languages"), 60, 15),
        "current_salary": current_salary,
        "expected_salary": expected_salary,
        "salary_currency": current_currency or expected_currency,
        "salary_period": current_period or expected_period,
        "notice_period_days": _int(data.get("notice_period_days"), 0, 365),
        "availability": _text(data.get("availability"), 300),
        "extra_emails": emails[1:5],
        "extra_phones": phones[1:5],
    }
    return ParsedResume(
        profile=profile,
        experiences=experiences,
        education=education,
        certifications=certifications[:50],
        skills=list(skills.values())[:200],
        review_reasons=list(dict.fromkeys(reasons))[:20],
        raw=data,
    )
