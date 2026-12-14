"""Vidya's LBS hostel feedback dashboard aggregation."""

import math
import re
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from api.db import db_client

_DIMENSIONS = (
    {
        "key": "food_score",
        "label": "Food quality",
        "keywords": ("भोजन", "खाना", "खाद्य", "स्वाद", "food", "meal"),
        "recommendation": "Review menu variety, taste, serving temperature, and meal hygiene with students each week.",
    },
    {
        "key": "cleanliness_score",
        "label": "Cleanliness",
        "keywords": (
            "सफाई",
            "स्वच्छता",
            "साफ-सफाई",
            "साफ सफाई",
            "cleanliness",
            "clean",
            "washroom",
            "bathroom",
            "hygiene",
        ),
        "recommendation": "Use a daily hostel cleaning checklist and record follow-up for bathrooms and shared areas.",
    },
    {
        "key": "safety_score",
        "label": "Student safety",
        "keywords": ("सुरक्षा", "सुरक्षित", "सुरक्षा व्यवस्था", "safety", "safe", "security"),
        "recommendation": "Review supervision, entry checks, and incident escalation with the hostel team.",
    },
    {
        "key": "staff_behavior_score",
        "label": "Warden and staff behavior",
        "keywords": (
            "व्यवहार",
            "बर्ताव",
            "staff behavior",
            "warden behavior",
            "कर्मचारियों का व्यवहार",
            "warden",
            "staff",
        ),
        "recommendation": "Discuss the reported interactions with the warden and set a clear parent response standard.",
    },
    {
        "key": "health_care_score",
        "label": "Health care response",
        "keywords": (
            "स्वास्थ्य",
            "चिकित्सा",
            "बीमार",
            "डॉक्टर",
            "health",
            "medical",
            "treatment",
            "medicine",
            "doctor",
        ),
        "recommendation": "Check response times, parent notification, and access to medical support for recent cases.",
    },
    {
        "key": "communication_score",
        "label": "Communication",
        "keywords": (
            "संपर्क",
            "संवाद",
            "बातचीत",
            "जानकारी",
            "communication",
            "contact",
            "update",
        ),
        "recommendation": "Set a predictable update channel and response window for parents contacting the hostel.",
    },
)

_HINDI_RATINGS = {
    "एक": 1,
    "१": 1,
    "दो": 2,
    "२": 2,
    "तीन": 3,
    "३": 3,
    "चार": 4,
    "४": 4,
    "पांच": 5,
    "पाँच": 5,
    "५": 5,
}
_RATING_ANSWER = re.compile(
    r"^(?:(?:मुझे(?: लगता है)?|मेरे हिसाब से|मेरी रेटिंग|मैं|रेटिंग|स्कोर|अंक|"
    r"i would say|i'd say|rating|score)\s*)?"
    r"([1-5१२३४५]|एक|दो|तीन|चार|पाँच|पांच)"
    r"(?:\s*(?:है|हैं|नंबर|अंक|स्कोर|दूँगा|दूंगा|दूँगी|दूंगी|/\s*5|out of 5|"
    r"में से पांच|में से ५))?$",
    re.IGNORECASE,
)
_RATING_CONFIRMATION = re.compile(
    r"([1-5१२३४५]|एक|दो|तीन|चार|पाँच|पांच)\s*अंक\s*के रूप में\s*"
    r"(?:दर्ज|रिकॉर्ड)",
    re.IGNORECASE,
)
_ACKNOWLEDGEMENTS = {"जी", "हाँ", "हां", "ठीक", "ठीक है", "अच्छा", "ओके", "ok", "yes", "no"}
_CALLBACK_PHRASES = (
    "callback",
    "call back",
    "call later",
    "बाद में",
    "फिर से फोन",
    "दोबारा फोन",
    "वापस फोन",
    "वापस कॉल",
    "अभी व्यस्त",
    "अभी बात नहीं",
    "बाद में बात",
)
_UNREACHABLE_STATUSES = {
    "no-answer",
    "no_answer",
    "busy",
    "failed",
    "failure",
    "cancelled",
    "canceled",
    "unreachable",
}
_CONCERN_TERMS = (
    "समस्या",
    "चिंता",
    "दिक्कत",
    "सुधार",
    "कमी",
    "परेशानी",
    "problem",
    "issue",
    "improve",
    "concern",
    "चाहिए",
    "खराब",
    "बुरा",
    "असुरक्षित",
    "नहीं मिलता",
    "देर",
    "उपेक्षा",
    "रूखा",
    "बेहतर",
    "साफ नहीं",
    "चाहता हूं",
    "चाहती हूं",
    "unsafe",
    "poor",
    "bad",
    "dirty",
    "missing",
    "lack of",
    "not enough",
    "not available",
    "no response",
    "rude",
    "unhelpful",
    "neglect",
    "better",
    "should be",
    "needs to",
    "need to",
    "please improve",
    "dirty",
    "delay",
)
_OPEN_QUESTION_CUES = (
    "क्या कोई एक बात",
    "कोई सुझाव",
    "सुझाव देना चाहेंगे",
    "एक बात बताइए",
    "एक चीज़",
    "बेहतर करें",
    "आखिरी सवाल",
    "last question",
    "one thing you would like",
    "anything you would like us to improve",
    "any suggestions",
    "improvement suggestion",
    "is there one thing",
)
_NO_ISSUE_PHRASES = (
    "no issue",
    "no issues",
    "nothing to improve",
    "nothing",
    "all good",
    "everything is fine",
    "कोई समस्या नहीं",
    "कोई दिक्कत नहीं",
    "कोई चिंता नहीं",
    "कोई सुझाव नहीं",
    "कुछ नहीं",
    "सब ठीक",
    "सब अच्छा",
    "सब बढ़िया",
    "कोई बात नहीं",
    "अभी कोई सुझाव नहीं",
    "सब कुछ ठीक है",
    "सब कुछ अच्छा है",
    "ठीक है",
    "अच्छा है",
    "बढ़िया है",
    "very good",
    "good",
    "fine",
    "all fine",
    "all is fine",
    "we are satisfied",
    "i am satisfied",
    "we are happy",
    "i am happy",
    "hostel is fine",
    "hostel is good",
    "everything is good",
    "everything is okay",
    "everything is ok",
    "food is good",
    "staff is good",
    "no changes needed",
    "nothing to add",
    "nothing needs improvement",
    "no need for improvement",
    "कोई बदलाव नहीं चाहिए",
    "कोई बदलाव की जरूरत नहीं",
    "कुछ नहीं, सब ठीक है",
    "सब सही है",
)
_NO_ISSUE_PATTERNS = (
    re.compile(
        r"^(?:no[, ]*)?(?:issues?|problems?|concerns?|suggestions?|nothing)"
        r"(?:\s+(?:at all|to improve|else))?$"
    ),
    re.compile(
        r"^(?:नहीं[, ]*)?(?:कोई\s+)?(?:समस्या|दिक्कत|चिंता|सुझाव)"
        r"\s+नहीं(?:\s+है|\s+हैं)?$"
    ),
    re.compile(r"^(?:सब|सभी|सब कुछ)\s+(?:ठीक|अच्छा|बढ़िया)(?:\s+है|\s+हैं)?$"),
    re.compile(
        r"^(?:कुछ नहीं[, ]*)?(?:सब|सब कुछ)\s+(?:ठीक|अच्छा|सही|बढ़िया)(?:\s+है|\s+हैं)?$"
    ),
)
_URGENT_CONCERN_TERMS = (
    "सुरक्षा की चिंता",
    "सुरक्षा समस्या",
    "असुरक्षित",
    "खतरे में",
    "धमकी",
    "मारपीट",
    "पिटाई",
    "पीटा",
    "छेड़छाड़",
    "शोषण",
    "हिंसा",
    "बदमाशी",
    "चोट",
    "दवा नहीं",
    "डॉक्टर नहीं",
    "इलाज नहीं",
    "लापरवाही",
    "बदसलूकी",
    "safety concern",
    "safety issue",
    "security concern",
    "health emergency",
    "medical emergency",
    "unsafe",
    "in danger",
    "threat",
    "abuse",
    "assault",
    "beaten",
    "was hit",
    "staff hit",
    "violence",
    "sexual abuse",
    "harass",
    "bully",
    "injur",
    "no doctor",
    "no medicine",
    "denied treatment",
    "not treated",
    "mistreat",
)


def _as_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    else:
        try:
            number = float(str(value).strip())
        except (TypeError, ValueError):
            return None
    return number if math.isfinite(number) else None


def _rating(value: Any) -> int | None:
    number = _as_number(value)
    if number is not None and 1 <= number <= 5 and number.is_integer():
        return int(number)
    if not isinstance(value, str):
        return None
    normalized = value.strip().lower().replace("٫", ".")
    if normalized in _HINDI_RATINGS:
        return _HINDI_RATINGS[normalized]
    if len(normalized) > 48:
        return None
    normalized = normalized.rstrip(".,!;:।?").strip()
    match = _RATING_ANSWER.fullmatch(normalized)
    if not match:
        return None
    token = match.group(1)
    if token in _HINDI_RATINGS:
        return _HINDI_RATINGS[token]
    return int(token.translate(str.maketrans("१२३४५", "12345")))


def _context(run: dict[str, Any]) -> dict[str, Any]:
    gathered = run.get("gathered_context") or {}
    extracted = (
        gathered.get("extracted_variables") if isinstance(gathered, dict) else None
    )
    initial = run.get("initial_context") or {}
    combined = dict(initial) if isinstance(initial, dict) else {}
    if isinstance(extracted, dict):
        combined.update(
            {key: value for key, value in extracted.items() if value is not None}
        )
    if isinstance(gathered, dict):
        combined.update(
            {
                key: value
                for key, value in gathered.items()
                if key != "extracted_variables" and value is not None
            }
        )
    return combined


def _messages(run: dict[str, Any]) -> list[dict[str, str]]:
    logs = run.get("logs") or {}
    events = logs.get("conversation") if isinstance(logs, dict) else None
    messages: list[dict[str, str]] = []
    for event in events if isinstance(events, list) else []:
        if not isinstance(event, dict):
            continue
        role = str(event.get("role") or event.get("speaker") or "").lower()
        content = (
            event.get("content") or event.get("text") or event.get("message") or ""
        )
        if isinstance(content, dict):
            content = content.get("text") or content.get("content") or ""
        if isinstance(content, list):
            content = " ".join(
                str(part.get("text") or "") if isinstance(part, dict) else str(part)
                for part in content
            )
        text = str(content).strip()
        if role and text:
            messages.append({"role": role, "text": text})
    return messages


def _transcript_scores(
    run: dict[str, Any],
) -> tuple[dict[str, int], dict[str, list[str]], list[str]]:
    messages = _messages(run)
    explicit_scores: dict[str, int] = {}
    confirmed_scores: dict[str, int] = {}
    comments: dict[str, list[str]] = defaultdict(list)
    user_texts: list[str] = []
    current_dimension: str | None = None
    by_key = {dimension["key"]: dimension for dimension in _DIMENSIONS}

    for message in messages:
        text = message["text"]
        if message["role"] in {"assistant", "bot", "agent"}:
            confirmation = _RATING_CONFIRMATION.search(text)
            confirmed_rating = _rating(confirmation.group(1)) if confirmation else None
            if current_dimension and confirmed_rating is not None:
                confirmed_scores[current_dimension] = confirmed_rating

            normalized = text.lower()
            if any(term in normalized for term in ("सुधार कर सकता", "एक बात बताइए")):
                current_dimension = None
                continue
            current_dimension = _prompt_dimension(normalized) or current_dimension
            continue
        if message["role"] not in {"user", "caller", "human", "customer"}:
            continue

        user_texts.append(text)
        if current_dimension is None:
            continue
        normalized_answer = text.strip().lower()
        parsed = _rating(normalized_answer)
        if parsed is not None:
            explicit_scores[current_dimension] = parsed
        elif len(normalized_answer) > 8 and normalized_answer not in _ACKNOWLEDGEMENTS:
            comment = _redact_contact_details(text)
            if comment and comment not in comments[current_dimension]:
                comments[current_dimension].append(comment)

    scores = {**confirmed_scores, **explicit_scores}
    context = _context(run)
    for key in by_key:
        parsed = _rating(context.get(key))
        if parsed is not None:
            scores[key] = parsed

    return scores, dict(comments), user_texts


def _prompt_dimension(text: str) -> str | None:
    if "सबसे पहले" in text and any(
        keyword in text for keyword in ("भोजन", "खाना", "खाद्य", "food", "meal")
    ):
        return "food_score"

    for cue in ("लेकिन", "अब आखिरी सवाल", "आखिरी सवाल"):
        if cue in text:
            target = text.rsplit(cue, 1)[1]
            matched = _last_matching_dimension(target)
            if matched:
                return matched
    return _last_matching_dimension(text)


def _last_matching_dimension(text: str) -> str | None:
    matches = [
        (text.rfind(keyword), dimension["key"])
        for dimension in _DIMENSIONS
        for keyword in dimension["keywords"]
        if keyword in text
    ]
    return max(matches)[1] if matches else None


def _redact_contact_details(value: str) -> str:
    without_phones = re.sub(r"\+?\d[\d\s().-]{7,}\d", "[redacted number]", value)
    return without_phones[:320].strip()


def _callbacks(run: dict[str, Any]) -> list[dict[str, Any]]:
    logs = run.get("logs") or {}
    events = logs.get("telephony_status_callbacks") if isinstance(logs, dict) else None
    return (
        [event for event in events if isinstance(event, dict)]
        if isinstance(events, list)
        else []
    )


def _call_facts(run: dict[str, Any]) -> dict[str, Any]:
    callbacks = _callbacks(run)
    context = _context(run)
    statuses = {
        str(value).strip().lower()
        for event in callbacks
        for value in (event.get("Event"), event.get("status"), event.get("CallStatus"))
        if value
    }
    statuses.add(str(context.get("call_status") or "").strip().lower())
    callback_durations = [
        number
        for event in callbacks
        for number in (
            _as_number(event.get("BillDuration")),
            _as_number(event.get("duration")),
        )
        if number is not None and number >= 0
    ]
    usage_duration = _as_number(
        (run.get("usage_info") or {}).get("call_duration_seconds")
    )
    seconds = (
        max(callback_durations) if callback_durations else max(usage_duration or 0, 0)
    )
    connected = seconds > 0 or any(
        value in statuses
        for value in ("answered", "in-progress", "in_progress", "in progress")
    )
    unreachable = not connected and (
        bool(statuses & _UNREACHABLE_STATUSES) or bool(run.get("is_completed"))
    )
    hangup_seen = any(
        "hangup" in status or status in {"completed", "complete"} for status in statuses
    )
    completed = connected and (bool(run.get("is_completed")) or hangup_seen)
    if connected and not completed:
        status = "In progress"
    elif completed:
        status = "Completed"
    elif unreachable:
        status = "Unreachable"
    else:
        status = "Pending"
    return {
        "seconds": seconds,
        "connected": connected,
        "completed": completed,
        "unreachable": unreachable,
        "status": status,
    }


def _truthy(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in {
        "true",
        "yes",
        "1",
        "urgent",
        "requested",
    }


def _callback_requested(run: dict[str, Any], user_texts: list[str]) -> bool:
    context = _context(run)
    if _truthy(context.get("callback_requested")):
        return True
    return any(
        phrase in message.lower()
        for message in user_texts
        for phrase in _CALLBACK_PHRASES
    )


def _student_details(context: dict[str, Any]) -> str:
    name = context.get("student_name") or context.get("student_name_or_id")
    student_id = context.get("student_id") or context.get("student_identifier")
    parts = []
    if name:
        parts.append(str(name).strip())
    if student_id and str(student_id).strip() != str(name or "").strip():
        parts.append(f"ID {student_id}")
    return " · ".join(parts) or "Not captured"


def _dimension_scores(
    run: dict[str, Any], transcript_scores: dict[str, int]
) -> dict[str, int]:
    context = _context(run)
    scores: dict[str, int] = {}
    for dimension in _DIMENSIONS:
        value = _rating(context.get(dimension["key"]))
        if value is None:
            value = transcript_scores.get(dimension["key"])
        if value is not None:
            scores[dimension["key"]] = value
    return scores


def _breakdown_value(context: dict[str, Any], keys: tuple[str, ...]) -> str | None:
    for key in keys:
        value = context.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    return None


def _open_ended_answer(run: dict[str, Any]) -> str | None:
    context = _context(run)
    extracted = context.get("improvement_suggestion")
    if extracted and str(extracted).strip().lower() not in {"none", "null", "n/a"}:
        return _redact_contact_details(str(extracted))

    awaiting_answer = False
    answers: list[str] = []
    for message in _messages(run):
        text = message["text"]
        normalized = text.lower()
        if message["role"] in {"assistant", "bot", "agent"}:
            if any(cue in normalized for cue in _OPEN_QUESTION_CUES):
                awaiting_answer = True
            elif awaiting_answer:
                awaiting_answer = False
            continue
        if (
            message["role"] in {"user", "caller", "human", "customer"}
            and awaiting_answer
        ):
            if text.strip():
                answers.append(text.strip())

    answer = " ".join(answers).strip()
    return _redact_contact_details(answer) if answer else None


def _is_no_issue_answer(text: str) -> bool:
    normalized = re.sub(r"[.,!?।;:]+$", "", text.lower().strip()).strip()
    return (
        normalized in _NO_ISSUE_PHRASES
        or normalized in _ACKNOWLEDGEMENTS
        or _rating(normalized) is not None
        or any(pattern.fullmatch(normalized) for pattern in _NO_ISSUE_PATTERNS)
    )


def _has_actionable_issue(text: str | None) -> bool:
    if not text:
        return False
    normalized = re.sub(r"[.,!?।;:]+$", "", text.lower().strip()).strip()
    if _is_no_issue_answer(normalized):
        return False
    if any(term in normalized for term in _CONCERN_TERMS):
        return True

    # The final survey prompt explicitly asks parents for an improvement idea.
    # Preserve short concrete answers (for example, "more lights") as follow-up
    # cases even when they do not contain a known complaint keyword.
    meaningful_words = re.findall(r"[a-z]+|[\u0900-\u097f]+", normalized)
    neutral_words = {
        "i",
        "we",
        "would",
        "like",
        "to",
        "say",
        "that",
        "is",
        "are",
        "the",
        "a",
        "an",
        "and",
        "with",
        "please",
        "जी",
        "हाँ",
        "हां",
        "बस",
        "धन्यवाद",
        "शुक्रिया",
        "thanks",
        "thank",
        "you",
        "very",
        "much",
        "appreciate",
        "everything",
        "all",
        "good",
        "fine",
        "great",
        "excellent",
        "happy",
        "satisfied",
        "okay",
        "ok",
        "well",
        "helpful",
        "caring",
        "nice",
        "polite",
        "supportive",
        "responsive",
        "hostel",
        "food",
        "staff",
        "room",
        "rooms",
        "washroom",
        "washrooms",
        "clean",
        "cleanliness",
        "hygiene",
        "safety",
        "security",
        "warden",
        "wardens",
        "behaviour",
        "behavior",
        "communication",
        "updates",
        "care",
        "response",
        "सब",
        "सभी",
        "कुछ",
        "ठीक",
        "अच्छा",
        "अच्छी",
        "अच्छे",
        "बढ़िया",
        "सही",
        "बहुत",
        "है",
        "हैं",
        "मुझे",
        "हमें",
        "हम",
        "खुश",
        "संतुष्ट",
        "लगा",
        "लगता",
        "लगती",
        "हॉस्टल",
        "भोजन",
        "खाना",
        "खाने",
        "कमरा",
        "कमरे",
        "वॉशरूम",
        "स्वच्छता",
        "सुरक्षा",
        "वार्डन",
        "स्टाफ",
        "व्यवहार",
        "देखभाल",
        "साफ",
        "स्वच्छ",
    }
    return any(word not in neutral_words for word in meaningful_words)


def _has_negative_feedback(text: str | None) -> bool:
    if not text or _is_no_issue_answer(text):
        return False
    normalized = text.lower()
    return any(term in normalized for term in (*_CONCERN_TERMS, *_URGENT_CONCERN_TERMS))


def _dedupe_feedback_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[Any, ...]] = set()
    unique: list[dict[str, Any]] = []
    for entry in entries:
        key = (
            entry.get("run_id"),
            entry.get("area"),
            entry.get("source"),
            tuple(entry.get("comments") or ()),
            entry.get("reason"),
        )
        if key in seen:
            continue
        seen.add(key)
        unique.append(entry)
    return unique


def _has_urgent_concern(text: str) -> bool:
    normalized = text.lower()
    return any(term in normalized for term in _URGENT_CONCERN_TERMS)


def _issue_area(text: str | None) -> str | None:
    if not text:
        return None
    normalized = text.lower()
    matches = [
        (normalized.rfind(keyword.lower()), dimension["label"])
        for dimension in _DIMENSIONS
        for keyword in dimension["keywords"]
        if keyword.lower() in normalized
    ]
    return max(matches)[1] if matches else None


class LbsFeedbackService:
    async def get_dashboard(
        self,
        *,
        organization_id: int,
        workflow_id: int,
        workflow_name: str,
        timezone: str,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> dict[str, Any]:
        zone = ZoneInfo(timezone)
        start_utc = (
            datetime.combine(start_date, time.min, tzinfo=zone).astimezone(UTC)
            if start_date
            else None
        )
        end_utc = (
            datetime.combine(
                end_date + timedelta(days=1), time.min, tzinfo=zone
            ).astimezone(UTC)
            if end_date
            else None
        )
        runs = await db_client.get_lbs_feedback_runs(
            organization_id=organization_id,
            workflow_id=workflow_id,
            start_utc=start_utc,
            end_utc=end_utc,
        )

        analyzed: list[dict[str, Any]] = []
        for run in runs:
            transcript_scores, comments, user_texts = _transcript_scores(run)
            scores = _dimension_scores(run, transcript_scores)
            facts = _call_facts(run)
            context = _context(run)
            open_ended_answer = _open_ended_answer(run)
            issue_text = open_ended_answer or (
                _redact_contact_details(str(context["improvement_suggestion"]))
                if context.get("improvement_suggestion")
                else None
            )
            urgent = _truthy(
                context.get("urgent_followup_flag")
            ) or _has_urgent_concern(
                " ".join(user_texts + ([issue_text] if issue_text else []))
            )
            analyzed.append(
                {
                    "run": run,
                    "context": context,
                    "scores": scores,
                    "comments": comments,
                    "user_texts": user_texts,
                    "facts": facts,
                    "open_ended_answer": open_ended_answer,
                    "issue_text": issue_text,
                    "issue_flag": _has_actionable_issue(issue_text),
                    "urgent_flag": urgent,
                    "callback_requested": _callback_requested(run, user_texts),
                }
            )

        attempted = len(analyzed)
        connected = sum(item["facts"]["connected"] for item in analyzed)
        completed = sum(item["facts"]["completed"] for item in analyzed)
        unreachable = sum(item["facts"]["unreachable"] for item in analyzed)
        callback_requests = sum(item["callback_requested"] for item in analyzed)
        minutes_consumed = sum(item["facts"]["seconds"] for item in analyzed) / 60
        pending_calls = [
            item for item in analyzed if item["facts"]["status"] == "In progress"
        ]
        now = datetime.now(UTC)
        pending_minutes = sum(
            max(0, (now - (item["run"]["created_at"].astimezone(UTC))).total_seconds())
            / 60
            for item in pending_calls
            if item["run"].get("created_at") is not None
        )

        dimension_rows: list[dict[str, Any]] = []
        score_distribution = {str(score): 0 for score in range(1, 6)}
        for dimension in _DIMENSIONS:
            values = [
                item["scores"][dimension["key"]]
                for item in analyzed
                if dimension["key"] in item["scores"]
            ]
            dimension_rows.append(
                {
                    "key": dimension["key"],
                    "label": dimension["label"],
                    "average": round(sum(values) / len(values), 2) if values else None,
                    "responses": len(values),
                    "distribution": {
                        str(score): sum(value == score for value in values)
                        for score in range(1, 6)
                    },
                }
            )
        overall_values = [
            sum(item["scores"].values()) / len(item["scores"])
            for item in analyzed
            if item["scores"]
        ]
        for item in analyzed:
            if item["scores"]:
                overall = sum(item["scores"].values()) / len(item["scores"])
                rounded = min(5, max(1, math.floor(overall + 0.5)))
                score_distribution[str(rounded)] += 1

        strengths: list[dict[str, Any]] = []
        challenges: list[dict[str, Any]] = []
        feedback_categories: dict[str, list[dict[str, Any]]] = {
            "what_went_well": [],
            "challenges": [],
            "flagged_issues": [],
            "suggestions": [],
        }
        recommendations: list[dict[str, Any]] = []
        follow_up_concerns: list[str] = []
        for item in analyzed:
            suggestion = item["context"].get("improvement_suggestion")
            if suggestion and _has_actionable_issue(str(suggestion)):
                follow_up_concerns.append(_redact_contact_details(str(suggestion)))
            if item["issue_flag"] and item["issue_text"]:
                follow_up_concerns.append(item["issue_text"])
            follow_up_concerns.extend(
                _redact_contact_details(text)
                for text in item["user_texts"]
                if len(text) > 24
                and any(term in text.lower() for term in _CONCERN_TERMS)
            )

        for dimension, row in zip(_DIMENSIONS, dimension_rows, strict=True):
            label = dimension["label"]
            average = row["average"]
            positive_comments: list[str] = []
            concern_comments: list[str] = []
            for item in analyzed:
                score = item["scores"].get(dimension["key"])
                comments = item["comments"].get(dimension["key"], [])
                run = item["run"]
                common = {
                    "run_id": run["id"],
                    "created_at": (
                        run["created_at"].isoformat() if run.get("created_at") else None
                    ),
                    "student": _student_details(item["context"]),
                    "area": label,
                    "rating": score,
                    "comments": list(dict.fromkeys(comments)),
                    "source": "rating",
                }
                if score is not None and score >= 4:
                    feedback_categories["what_went_well"].append(common)
                elif score is not None and score in (2, 3):
                    feedback_categories["challenges"].append(common)
                    # The user requested that every challenge also be visible
                    # in the flagged issues tab.
                    feedback_categories["flagged_issues"].append(
                        {
                            **common,
                            "reason": f"Challenge rating {score}/5",
                            "priority": "medium",
                        }
                    )
                elif score == 1:
                    feedback_categories["flagged_issues"].append(
                        {**common, "reason": "Rating 1/5", "priority": "high"}
                    )

                for comment in comments:
                    # Rating 1 and 2–3 entries already carry these comments in
                    # the flagged list. High-rated or unrated negative remarks
                    # need their own flagged entry.
                    if (score is None or score >= 4) and _has_negative_feedback(
                        comment
                    ):
                        feedback_categories["flagged_issues"].append(
                            {
                                **common,
                                "rating": score,
                                "comments": [comment],
                                "source": "negative_comment",
                                "reason": comment,
                                "priority": (
                                    "high" if _has_urgent_concern(comment) else "medium"
                                ),
                            }
                        )
                if score is not None and score >= 4:
                    positive_comments.extend(comments)
                if score is not None and score <= 3:
                    concern_comments.extend(comments)
                suggestion = item["context"].get("improvement_suggestion")
                if suggestion and _has_actionable_issue(str(suggestion)):
                    suggestion_text = _redact_contact_details(str(suggestion))
                    suggestion_normalized = suggestion_text.lower()
                    if (score is None or score <= 3) and any(
                        keyword in suggestion_normalized
                        for keyword in dimension["keywords"]
                    ):
                        concern_comments.append(suggestion_text)

            if average is not None and average >= 4:
                strengths.append(
                    {
                        "area": label,
                        "average": average,
                        "comments": list(dict.fromkeys(positive_comments))[:3],
                    }
                )
            if average is not None and average <= 3:
                challenges.append(
                    {
                        "area": label,
                        "average": average,
                        "comments": list(dict.fromkeys(concern_comments))[:3],
                    }
                )

            if average is None:
                recommendation = "Capture a clear 1–5 response for this area on each completed parent call."
            elif average < 3:
                recommendation = dimension["recommendation"]
            elif average < 4:
                recommendation = f"Review recent comments about {label.lower()} with the hostel team and agree one measurable follow-up."
            else:
                recommendation = f"Maintain the current approach to {label.lower()} and keep checking it in parent feedback."
            recommendations.append(
                {"area": label, "average": average, "action": recommendation}
            )

        for item in analyzed:
            run = item["run"]
            common = {
                "run_id": run["id"],
                "created_at": (
                    run["created_at"].isoformat() if run.get("created_at") else None
                ),
                "student": _student_details(item["context"]),
            }
            suggestion_text = item["issue_text"]
            if suggestion_text and not _is_no_issue_answer(suggestion_text):
                suggestion_entry = {
                    **common,
                    "area": "Overall feedback",
                    "rating": None,
                    "comments": [suggestion_text],
                    "source": "suggestion",
                }
                feedback_categories["suggestions"].append(suggestion_entry)
                if _has_negative_feedback(suggestion_text):
                    feedback_categories["flagged_issues"].append(
                        {
                            **suggestion_entry,
                            "source": "negative_suggestion",
                            "reason": suggestion_text,
                            "priority": "high" if item["urgent_flag"] else "medium",
                        }
                    )

            for text in item["user_texts"]:
                if text == suggestion_text or not _has_negative_feedback(text):
                    continue
                redacted = _redact_contact_details(text)
                feedback_categories["flagged_issues"].append(
                    {
                        **common,
                        "area": _issue_area(text) or "General feedback",
                        "rating": None,
                        "comments": [redacted],
                        "source": "negative_comment",
                        "reason": redacted,
                        "priority": "high" if _has_urgent_concern(text) else "medium",
                    }
                )

        flagged_cases = []
        class_groups: dict[str, list[float]] = defaultdict(list)
        block_groups: dict[str, list[float]] = defaultdict(list)
        for item in analyzed:
            context = item["context"]
            scores = item["scores"]
            urgent = item["urgent_flag"]
            low_flag = _truthy(context.get("low_score_flag"))
            issue_flag = item["issue_flag"]
            low_areas = [
                dimension["label"]
                for dimension in _DIMENSIONS
                if scores.get(dimension["key"], 6) <= 2
            ]
            if urgent or low_areas or low_flag or issue_flag:
                worst = (
                    min(
                        (scores[dimension["key"]], dimension["label"])
                        for dimension in _DIMENSIONS
                        if dimension["key"] in scores
                    )
                    if scores
                    else None
                )
                concern = item["issue_text"] or (
                    f"Low score for {', '.join(low_areas)}"
                    if low_areas
                    else "Urgent follow-up requested"
                )
                priority = "high" if urgent or (worst and worst[0] == 1) else "medium"
                if low_flag and not urgent and not low_areas and not issue_flag:
                    priority = "low"
                run = item["run"]
                flagged_cases.append(
                    {
                        "run_id": run["id"],
                        "created_at": run["created_at"].isoformat()
                        if run.get("created_at")
                        else None,
                        "student": _student_details(context),
                        "concern": _redact_contact_details(concern)[:320],
                        "priority": priority,
                        "lowest_score": worst[0] if worst else None,
                        "area": (
                            worst[1]
                            if low_areas and worst
                            else _issue_area(item["issue_text"])
                            or (worst[1] if worst and urgent else "Open-ended feedback")
                        ),
                    }
                )

            if scores:
                average = sum(scores.values()) / len(scores)
                class_name = _breakdown_value(
                    context, ("class", "class_name", "student_class", "grade")
                )
                hostel_block = _breakdown_value(
                    context, ("hostel_block", "block", "hostel", "hostel_name")
                )
                if class_name:
                    class_groups[class_name].append(average)
                if hostel_block:
                    block_groups[hostel_block].append(average)

        breakdowns = [
            {
                "type": group_type,
                "group": group,
                "calls": len(values),
                "average": round(sum(values) / len(values), 2),
            }
            for group_type, groups in (
                ("Class", class_groups),
                ("Hostel block", block_groups),
            )
            for group, values in sorted(groups.items())
        ]

        # A one-day report is an operational view and needs every call from that day.
        # Keep the bounded recent-call list for longer date ranges and all-time views.
        calls_to_return = (
            analyzed
            if start_date is not None and start_date == end_date
            else analyzed[:20]
        )
        recent_calls = []
        for item in calls_to_return:
            run = item["run"]
            recent_calls.append(
                {
                    "run_id": run["id"],
                    "created_at": run["created_at"].isoformat()
                    if run.get("created_at")
                    else None,
                    "status": item["facts"]["status"],
                    "duration_seconds": round(item["facts"]["seconds"]),
                    "transcript_available": bool(
                        run.get("transcript_url") or _messages(run)
                    ),
                    "score_count": len(item["scores"]),
                }
            )

        return {
            "workflow_id": workflow_id,
            "workflow_name": workflow_name,
            "start_date": start_date.isoformat() if start_date else None,
            "end_date": end_date.isoformat() if end_date else None,
            "timezone": timezone,
            "metrics": {
                "calls_attempted": attempted,
                "calls_connected": connected,
                "calls_completed": completed,
                "callback_requests": callback_requests,
                "unreachable_numbers": unreachable,
                "minutes_consumed": round(minutes_consumed, 2),
                "pending_minutes": round(pending_minutes, 2),
                "pending_calls": len(pending_calls),
            },
            "overall_satisfaction": round(sum(overall_values) / len(overall_values), 2)
            if overall_values
            else None,
            "overall_score_responses": len(overall_values),
            "score_distribution": score_distribution,
            "dimensions": dimension_rows,
            "strengths": strengths,
            "challenges": challenges,
            "feedback_categories": {
                key: _dedupe_feedback_entries(entries)
                for key, entries in feedback_categories.items()
            },
            "follow_up_concerns": list(dict.fromkeys(follow_up_concerns))[:12],
            "flagged_cases": sorted(
                flagged_cases,
                key=lambda case: (
                    {"high": 0, "medium": 1, "low": 2}[case["priority"]],
                    case["created_at"] or "",
                ),
            ),
            "recommendations": recommendations,
            "breakdowns": breakdowns,
            "breakdown_notice": "Class and hostel block are not captured in this workflow yet."
            if not breakdowns
            else None,
            "recent_calls": recent_calls,
        }
