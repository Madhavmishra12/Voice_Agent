"""Deterministic clean-up of parsed resume data.

Contacts are read from the resume text with patterns (not by the model), dates
are normalized to ``YYYY-MM``, and total experience is computed by merging the
date ranges of all jobs, so overlapping jobs are not counted twice.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from datetime import date

import phonenumbers
from email_validator import EmailNotValidError, validate_email

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
URL_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:linkedin\.com/in/|github\.com/|gitlab\.com/|behance\.net/|dribbble\.com/)[A-Za-z0-9_\-./%]+",
    re.IGNORECASE,
)
PRESENT_WORDS = {
    "present",
    "current",
    "currently",
    "now",
    "till date",
    "to date",
    "today",
    "ongoing",
    "till now",
    "date",
}
MONTHS = {
    m: i
    for i, names in enumerate(
        [
            ("jan", "january"),
            ("feb", "february"),
            ("mar", "march"),
            ("apr", "april"),
            ("may",),
            ("jun", "june"),
            ("jul", "july"),
            ("aug", "august"),
            ("sep", "sept", "september"),
            ("oct", "october"),
            ("nov", "november"),
            ("dec", "december"),
        ],
        start=1,
    )
    for m in names
}


# ---------------------------------------------------------------------------
# Contacts
# ---------------------------------------------------------------------------


def find_emails(text: str) -> list[str]:
    found: list[str] = []
    for match in EMAIL_RE.findall(text or ""):
        email = normalize_email(match)
        if email and email not in found:
            found.append(email)
    return found


def normalize_email(value: str | None) -> str | None:
    if not value:
        return None
    candidate = value.strip().strip(".,;:()<>[]").lower()
    try:
        return validate_email(candidate, check_deliverability=False).normalized.lower()
    except EmailNotValidError:
        return None


def normalize_phone(value: str | None, default_region: str = "IN") -> str | None:
    """Return the number in E.164 form (+919876543210), or None."""
    if not value:
        return None
    try:
        number = phonenumbers.parse(value, default_region)
    except phonenumbers.NumberParseException:
        return None
    if not phonenumbers.is_valid_number(number):
        return None
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


def find_phones(text: str, default_region: str = "IN") -> list[str]:
    found: list[str] = []
    for match in phonenumbers.PhoneNumberMatcher(text or "", default_region):
        formatted = phonenumbers.format_number(
            match.number, phonenumbers.PhoneNumberFormat.E164
        )
        if formatted not in found:
            found.append(formatted)
    return found


def find_links(text: str) -> list[str]:
    links: list[str] = []
    for match in URL_RE.findall(text or ""):
        link = match.rstrip(".,;)")
        if not link.lower().startswith("http"):
            link = "https://" + link
        if link not in links:
            links.append(link)
    return links


# ---------------------------------------------------------------------------
# Dates and experience
# ---------------------------------------------------------------------------


def normalize_month(value, today: date | None = None) -> str | None:
    """Turn '2019-03', 'Mar 2019', '03/2019' or '2019' into 'YYYY-MM'.

    Returns None for 'Present' and anything unreadable. A bare year becomes
    January of that year.
    """
    if value is None:
        return None
    text = str(value).strip().lower()
    if not text or text in PRESENT_WORDS:
        return None
    today = today or date.today()

    match = re.fullmatch(r"(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?", text)
    if match:
        year, month = int(match.group(1)), int(match.group(2))
    elif match := re.fullmatch(r"(\d{1,2})[-/.](\d{4})", text):
        month, year = int(match.group(1)), int(match.group(2))
    elif match := re.fullmatch(r"([a-z]+)\.?[\s,'-]*(\d{2}|\d{4})", text):
        word = match.group(1)
        month = MONTHS.get(word) or MONTHS.get(word[:3])
        year = int(match.group(2))
        if year < 100:
            year += 2000 if year <= today.year % 100 else 1900
        if not month:
            return None
    elif match := re.fullmatch(r"(\d{4})", text):
        year, month = int(match.group(1)), 1
    else:
        return None
    if not (1 <= month <= 12) or not (1950 <= year <= today.year + 1):
        return None
    return f"{year:04d}-{month:02d}"


def _month_index(value: str) -> int:
    year, month = value.split("-")
    return int(year) * 12 + int(month) - 1


def months_between(
    start: str | None, end: str | None, today: date | None = None
) -> int | None:
    """Inclusive months from start to end ('YYYY-MM'); end None means today."""
    if not start:
        return None
    today = today or date.today()
    end_index = _month_index(end) if end else today.year * 12 + today.month - 1
    span = end_index - _month_index(start) + 1
    return span if span > 0 else None


def total_experience_months(
    ranges: list[tuple[str | None, str | None]], today: date | None = None
) -> int | None:
    """Months covered by the union of (start, end) ranges; overlaps count once."""
    today = today or date.today()
    now = today.year * 12 + today.month - 1
    intervals = []
    for start, end in ranges:
        if not start:
            continue
        begin = _month_index(start)
        finish = _month_index(end) if end else now
        if finish >= begin:
            intervals.append((begin, min(finish, now)))
    if not intervals:
        return None
    intervals.sort()
    total = 0
    current_start, current_end = intervals[0]
    for begin, finish in intervals[1:]:
        if begin <= current_end + 1:
            current_end = max(current_end, finish)
        else:
            total += current_end - current_start + 1
            current_start, current_end = begin, finish
    total += current_end - current_start + 1
    return total


# ---------------------------------------------------------------------------
# Skills and text
# ---------------------------------------------------------------------------

SKILL_ALIASES = {
    "js": "javascript",
    "ts": "typescript",
    "reactjs": "react",
    "react.js": "react",
    "nodejs": "node.js",
    "node": "node.js",
    "vuejs": "vue.js",
    "vue": "vue.js",
    "nextjs": "next.js",
    "golang": "go",
    "postgres": "postgresql",
    "k8s": "kubernetes",
    "ml": "machine learning",
    "dl": "deep learning",
    "nlp": "natural language processing",
    "aws cloud": "aws",
    "amazon web services": "aws",
    "gcp": "google cloud",
    "ms excel": "excel",
    "microsoft excel": "excel",
    "c sharp": "c#",
    "csharp": "c#",
    "cpp": "c++",
    "py": "python",
    "sklearn": "scikit-learn",
}


def normalize_skill(name: str) -> str:
    """Lower-case, tidy spacing and map common aliases ('ReactJS' -> 'react')."""
    text = unicodedata.normalize("NFKC", name or "").strip().lower()
    text = re.sub(r"\s+", " ", text).strip(" .,;:-")
    return SKILL_ALIASES.get(text, text)[:120]


def tidy_name(name: str) -> str:
    """'ARJUN MEHTA' -> 'Arjun Mehta'; keeps short particles like 'de' lower."""
    words = []
    for index, word in enumerate(name.split()):
        lower = word.lower()
        if index and lower in {"de", "da", "van", "von", "bin", "binti", "al"}:
            words.append(lower)
        else:
            words.append(
                "-".join(part[:1].upper() + part[1:] for part in lower.split("-"))
            )
    return " ".join(words)


def text_fingerprint(text: str) -> str:
    """Hash of the resume text with spacing and case removed, for duplicates."""
    normalized = re.sub(r"\W+", "", unicodedata.normalize("NFKC", text or "").lower())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def appears_in(value: str, text: str) -> bool:
    """Whether a short value (company, title) is present in the resume text."""
    if not value:
        return True
    squash = lambda s: re.sub(r"[^a-z0-9]+", "", s.lower())
    needle = squash(value)
    if not needle:
        return True
    haystack = squash(text)
    if needle in haystack:
        return True
    # Accept when most words appear (e.g. 'Tata Consultancy Services Ltd').
    words = [squash(w) for w in re.split(r"\s+", value) if len(squash(w)) > 2]
    if not words:
        return False
    hits = sum(1 for w in words if w in haystack)
    return hits / len(words) >= 0.6
