import io
import uuid
from datetime import date
from types import SimpleNamespace

import pytest

from api.db.models import OrganizationModel, UserModel
from api.services.recruitment import extraction, normalize, parsing, pipeline

TODAY = date(2026, 12, 15)


# ---------------------------------------------------------------------------
# Sample files
# ---------------------------------------------------------------------------


def make_pdf(lines: list[str]) -> bytes:
    """A one-page PDF with a real text layer (Helvetica), no libraries needed."""

    def esc(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    body = (
        "BT /F1 11 Tf 14 TL 60 780 Td "
        + " ".join(f"({esc(l)}) Tj T*" for l in lines)
        + " ET"
    )
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(body)} >>\nstream\n{body}\nendstream",
    ]
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for number, obj in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(f"{number} 0 obj\n{obj}\nendobj\n".encode("latin-1"))
    xref = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        out.write(f"{offset:010d} 00000 n \n".encode())
    out.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return out.getvalue()


def make_docx_with_columns() -> bytes:
    """A two-column resume laid out with a table, as many Word templates do."""
    import docx

    document = docx.Document()
    document.add_heading("Priya Sharma", level=1)
    table = document.add_table(rows=1, cols=2)
    left, right = table.rows[0].cells
    left.paragraphs[0].text = "Contact"
    left.add_paragraph("priya.sharma@example.com")
    left.add_paragraph("+91 98765 43210")
    left.add_paragraph("Skills: Python, Django, PostgreSQL")
    right.paragraphs[0].text = "Experience"
    right.add_paragraph("Senior Software Engineer, Infosys (Jan 2021 - Present)")
    right.add_paragraph("Built payment APIs used by 3 banks.")
    document.add_paragraph("Education: B.Tech, Computer Science, VIT University, 2016")
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


RESUME_LINES = [
    "Priya Sharma",
    "Senior Software Engineer | Bengaluru, India",
    "priya.sharma@example.com  +91 98765 43210  linkedin.com/in/priyasharma",
    "Experience",
    "Infosys - Senior Software Engineer, Jan 2021 - Present",
    "Built payment APIs in Python and Django used by 3 banks.",
    "Wipro - Software Engineer, Jul 2016 - Dec 2020",
    "Maintained PostgreSQL reporting for retail clients.",
    "Education",
    "B.Tech Computer Science, VIT University, 2012 - 2016",
    "Certifications: AWS Certified Developer (2022)",
    "Notice period: 60 days",
]
RESUME_TEXT = "\n".join(RESUME_LINES)


def model_answer(**overrides) -> dict:
    answer = {
        "full_name": "Priya Sharma",
        "emails": ["priya.sharma@example.com"],
        "phones": ["+91 98765 43210"],
        "headline": "Senior Software Engineer",
        "summary": "",
        "current_location": "Bengaluru, India",
        "preferred_locations": [],
        "stated_total_experience_years": None,
        "experiences": [
            {
                "company": "Infosys",
                "title": "Senior Software Engineer",
                "employment_type": "",
                "location": "",
                "start": "2021-01",
                "end": "",
                "is_current": True,
                "industry": "IT services",
                "responsibilities": [
                    "Built payment APIs in Python and Django used by 3 banks."
                ],
                "achievements": [],
                "skills": ["Python", "Django"],
            },
            {
                "company": "Wipro",
                "title": "Software Engineer",
                "employment_type": "",
                "location": "",
                "start": "Jul 2016",
                "end": "Dec 2020",
                "is_current": False,
                "industry": "IT services",
                "responsibilities": [
                    "Maintained PostgreSQL reporting for retail clients."
                ],
                "achievements": [],
                "skills": ["PostgreSQL", "python"],
            },
        ],
        "education": [
            {
                "degree": "B.Tech",
                "field_of_study": "Computer Science",
                "institution": "VIT University",
                "start_year": 2012,
                "end_year": 2016,
                "grade": "",
            }
        ],
        "certifications": [
            {"name": "AWS Certified Developer", "issuer": "AWS", "year": 2022}
        ],
        "awards": [],
        "skills": [
            {"name": "Python", "category": "technical"},
            {"name": "Django", "category": "technical"},
            {"name": "Communication", "category": "soft"},
        ],
        "industries": [],
        "languages": ["English", "Hindi"],
        "current_salary": {"amount": None, "currency": "", "period": ""},
        "expected_salary": {"amount": None, "currency": "", "period": ""},
        "notice_period_days": 60,
        "availability": "",
    }
    answer.update(overrides)
    return answer


# ---------------------------------------------------------------------------
# Normalization
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("2019-03", "2019-03"),
        ("Mar 2019", "2019-03"),
        ("March, 2019", "2019-03"),
        ("Sept 2019", "2019-09"),
        ("03/2019", "2019-03"),
        ("2019", "2019-01"),
        ("Jan '21", "2021-01"),
        ("Present", None),
        ("till date", None),
        ("someday", None),
        ("2031-01", None),
    ],
)
def test_normalize_month(raw, expected):
    assert normalize.normalize_month(raw, TODAY) == expected


def test_total_experience_counts_overlapping_jobs_once():
    ranges = [("2016-07", "2020-12"), ("2020-06", "2021-03"), ("2021-01", None)]
    # Jul 2016 to Dec 2026 continuously = 126 months.
    assert normalize.total_experience_months(ranges, TODAY) == 126
    # A gap is not counted.
    assert (
        normalize.total_experience_months(
            [("2020-01", "2020-12"), ("2022-01", "2022-06")], TODAY
        )
        == 18
    )
    assert normalize.total_experience_months([], TODAY) is None


def test_contacts_are_read_from_text():
    text = "Mail: Priya.Sharma@Example.com, call 098765 43210 or +1 (415) 555-0132"
    assert normalize.find_emails(text) == ["priya.sharma@example.com"]
    assert normalize.find_phones(text) == ["+919876543210", "+14155550132"]
    assert normalize.normalize_phone("not a phone") is None
    assert normalize.find_links("see linkedin.com/in/priya-s.") == [
        "https://linkedin.com/in/priya-s"
    ]


def test_skill_aliases_and_grounding():
    assert normalize.normalize_skill(" ReactJS ") == "react"
    assert normalize.normalize_skill("K8s") == "kubernetes"
    assert normalize.appears_in(
        "Tata Consultancy Services Ltd", "worked at Tata Consultancy Services"
    )
    assert not normalize.appears_in("Google", RESUME_TEXT)
    assert normalize.tidy_name("ARJUN MEHTA") == "Arjun Mehta"
    assert normalize.tidy_name("maria de souza-lima") == "Maria de Souza-Lima"
    assert normalize.text_fingerprint("A  b\nC") == normalize.text_fingerprint("a b c")


# ---------------------------------------------------------------------------
# Building the profile from the model's answer
# ---------------------------------------------------------------------------


def test_build_profile_computes_experience_and_skills():
    parsed = parsing.build_profile(model_answer(), RESUME_TEXT, TODAY)
    profile = parsed.profile
    assert profile["email"] == "priya.sharma@example.com"
    assert profile["phone"] == "+919876543210"
    assert profile["links"] == ["https://linkedin.com/in/priyasharma"]
    assert profile["current_title"] == "Senior Software Engineer"
    assert profile["current_company"] == "Infosys"
    # Jul 2016 - Dec 2020 (54) + Jan 2021 - Dec 2026 (72)
    assert profile["total_experience_months"] == 126
    assert profile["notice_period_days"] == 60
    assert profile["industries"] == ["IT services"]
    assert [job["months"] for job in parsed.experiences] == [72, 54]
    assert parsed.experiences[1]["start_date"] == "2016-07"

    skills = {s["normalized"]: s for s in parsed.skills}
    assert skills["python"]["months"] == 126  # used in both jobs
    assert skills["python"]["last_used_year"] == 2026
    assert skills["postgresql"]["months"] == 54
    assert skills["communication"]["category"] == "soft"
    assert parsed.certifications[0]["name"] == "AWS Certified Developer"
    assert parsed.review_reasons == []


def test_build_profile_flags_invented_or_inconsistent_details():
    answer = model_answer(stated_total_experience_years=15, emails=["someone@else.com"])
    answer["experiences"][0]["company"] = "Google"
    parsed = parsing.build_profile(answer, RESUME_TEXT, TODAY)
    reasons = " ".join(parsed.review_reasons)
    assert "Company 'Google' was not found" in reasons
    assert "states about 15 years" in reasons
    # An email the model gives that is not in the text is ignored.
    assert parsed.profile["email"] == "priya.sharma@example.com"
    assert parsed.profile["extra_emails"] == []


def test_build_profile_handles_missing_dates_and_contacts():
    answer = model_answer(full_name="", emails=[], phones=[])
    answer["experiences"][1]["start"] = "a while ago"
    parsed = parsing.build_profile(
        answer,
        "Infosys Senior Software Engineer Wipro Software Engineer VIT University",
        TODAY,
    )
    reasons = " ".join(parsed.review_reasons)
    assert "No candidate name" in reasons
    assert "No email address or phone number" in reasons
    assert "no dates or length" in reasons
    assert parsed.profile["total_experience_months"] == 72


# ---------------------------------------------------------------------------
# Text extraction
# ---------------------------------------------------------------------------


def test_extracts_pdf_text(tmp_path, monkeypatch):
    monkeypatch.setenv("RESUME_DISABLE_DOCLING", "1")
    path = tmp_path / "resume.pdf"
    path.write_bytes(make_pdf(RESUME_LINES))
    result = extraction.extract_resume_text(str(path), "resume.pdf")
    assert result.method == "pypdf"
    assert result.page_count == 1
    assert "Infosys - Senior Software Engineer" in result.text
    assert "priya.sharma@example.com" in result.text


def test_extracts_docx_tables_in_reading_order(tmp_path, monkeypatch):
    monkeypatch.setenv("RESUME_DISABLE_DOCLING", "1")
    path = tmp_path / "resume.docx"
    path.write_bytes(make_docx_with_columns())
    result = extraction.extract_resume_text(str(path), "resume.docx")
    text = result.text
    assert text.index("Priya Sharma") < text.index("priya.sharma@example.com")
    assert text.index("Senior Software Engineer, Infosys") < text.index(
        "Education: B.Tech"
    )
    assert "+91 98765 43210" in text


def test_scanned_or_unsupported_files_get_clear_errors(tmp_path, monkeypatch):
    monkeypatch.setenv("RESUME_DISABLE_DOCLING", "1")
    monkeypatch.setattr(extraction, "_tesseract_path", lambda: None)
    blank = tmp_path / "scan.pdf"
    blank.write_bytes(make_pdf([]))
    with pytest.raises(extraction.ResumeExtractionError, match="scanned"):
        extraction.extract_resume_text(str(blank), "scan.pdf")
    with pytest.raises(extraction.ResumeExtractionError, match="not supported"):
        extraction.extract_resume_text(str(blank), "resume.xlsx")
    monkeypatch.setattr(extraction, "_soffice_path", lambda: None)
    with pytest.raises(extraction.ResumeExtractionError, match="LibreOffice"):
        extraction.extract_resume_text(str(blank), "old.doc")


needs_ocr = pytest.mark.skipif(
    not (extraction.ocr_available() and __import__("shutil").which("pdftoppm")),
    reason="Tesseract and poppler are not installed",
)


def _scan_of(tmp_path, lines) -> tuple:
    """Render a text PDF to an image, then wrap the image in a PDF (no text layer)."""
    import subprocess

    from PIL import Image

    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(make_pdf(lines))
    subprocess.run(
        [
            "pdftoppm",
            "-r",
            "200",
            "-png",
            "-singlefile",
            str(pdf),
            str(tmp_path / "page"),
        ],
        check=True,
    )
    image = Image.open(tmp_path / "page.png").convert("L")
    scanned = tmp_path / "scanned.pdf"
    image.save(scanned, resolution=200)
    photo = tmp_path / "photo.jpg"
    image.save(photo, quality=80)
    return scanned, photo


@needs_ocr
def test_scanned_pdf_and_photo_are_read_with_ocr(tmp_path, monkeypatch):
    monkeypatch.setenv("RESUME_DISABLE_DOCLING", "1")
    scanned, photo = _scan_of(tmp_path, RESUME_LINES)
    result = extraction.extract_resume_text(str(scanned), "scanned.pdf")
    assert result.method == "pypdf+tesseract"
    assert result.ocr_pages == 1
    assert "priya.sharma@example.com" in result.text
    assert "Infosys" in result.text
    image = extraction.extract_resume_text(str(photo), "photo.jpg")
    assert image.method == "tesseract"
    assert "Wipro" in image.text


# ---------------------------------------------------------------------------
# Upload -> parse -> candidate
# ---------------------------------------------------------------------------


class MemoryStorage:
    def __init__(self):
        self.files: dict[str, bytes] = {}

    async def acreate_file_from_bytes(self, key, data):
        self.files[key] = data
        return True

    async def adownload_file(self, key, local_path):
        if key not in self.files:
            return False
        with open(local_path, "wb") as handle:
            handle.write(self.files[key])
        return True

    async def adelete_file(self, key):
        self.files.pop(key, None)
        return True


@pytest.fixture
async def agency(db_session, async_session, monkeypatch):
    org = OrganizationModel(provider_id=f"recruit-{uuid.uuid4().hex}")
    async_session.add(org)
    await async_session.flush()
    user = UserModel(
        provider_id=f"recruit-{uuid.uuid4().hex}", selected_organization_id=org.id
    )
    async_session.add(user)
    await async_session.flush()

    storage = MemoryStorage()
    import api.services.storage as storage_module

    monkeypatch.setattr(storage_module, "storage_fs", storage)
    monkeypatch.setenv("RESUME_DISABLE_DOCLING", "1")
    calls = []

    async def fake_model(organization_id, text):
        calls.append(text)
        return model_answer(), "test-model"

    monkeypatch.setattr(parsing, "ask_model", fake_model)

    async def upload(lines=RESUME_LINES, name="priya.pdf"):
        resume = await pipeline.store_uploaded_resume(
            org.id,
            filename=name,
            data=make_pdf(lines),
            uploaded_by=user.id,
            enqueue=False,
        )
        if resume.status == "pending":
            resume = await pipeline.process_resume(org.id, resume.id)
        return resume

    return SimpleNamespace(
        org=org, user=user, storage=storage, calls=calls, upload=upload
    )


@pytest.mark.asyncio
async def test_resume_becomes_candidate_profile(db_session, async_session, agency):
    resume = await agency.upload()
    assert resume.status == "parsed", resume.error
    assert resume.parser_model == "test-model"
    assert resume.extraction["method"] == "pypdf"

    candidate = await db_session.get_candidate(resume.candidate_id, agency.org.id)
    assert candidate.full_name == "Priya Sharma"
    assert candidate.total_experience_months is not None
    assert candidate.latest_resume_id == resume.id
    assert candidate.field_sources["email"] == f"resume:{resume.id}"

    sections = await db_session.get_candidate_sections(candidate.id, agency.org.id)
    assert [job.company for job in sections["experiences"]] == ["Infosys", "Wipro"]
    assert sections["education"][0].institution == "VIT University"
    assert {s.normalized for s in sections["skills"]} == {
        "python",
        "django",
        "communication",
        "postgresql",
    }

    items, total, skills = await db_session.list_candidates(
        agency.org.id, skills=["python", "django"]
    )
    assert total == 1 and items[0].id == candidate.id
    assert "Python" in skills[candidate.id]
    _, none_total, _ = await db_session.list_candidates(agency.org.id, skills=["java"])
    assert none_total == 0
    _, senior_total, _ = await db_session.list_candidates(
        agency.org.id, min_experience_months=240
    )
    assert senior_total == 0

    # Another organization sees nothing.
    other = OrganizationModel(provider_id=f"recruit-{uuid.uuid4().hex}")
    async_session.add(other)
    await async_session.flush()
    assert await db_session.get_candidate(candidate.id, other.id) is None
    assert (await db_session.list_candidates(other.id))[1] == 0


@pytest.mark.asyncio
async def test_duplicates_and_new_versions(db_session, agency):
    first = await agency.upload()
    # Exact same file: recorded as duplicate, not parsed again.
    copy = await agency.upload(name="priya-copy.pdf")
    assert copy.status == "duplicate"
    assert copy.duplicate_of_id == first.id
    assert copy.candidate_id == first.candidate_id
    assert len(agency.calls) == 1

    # Same text in a different file (e.g. re-saved PDF): duplicate after extraction.
    resaved = await agency.upload(
        lines=[*RESUME_LINES[:-1], "Notice  period: 60 days"], name="resaved.pdf"
    )
    assert resaved.status == "duplicate"
    assert len(agency.calls) == 1

    # A recruiter corrects the title; a newer resume of the same person keeps it.
    await db_session.update_candidate(
        first.candidate_id,
        agency.org.id,
        {
            "current_title": "Lead Engineer",
            "edited_fields": ["current_title"],
            "expected_salary": 3500000,
        },
    )
    newer = await agency.upload(
        lines=[*RESUME_LINES, "Open to relocation"], name="priya-2027.pdf"
    )
    assert newer.status == "parsed"
    assert newer.candidate_id == first.candidate_id
    candidate = await db_session.get_candidate(first.candidate_id, agency.org.id)
    assert candidate.current_title == "Lead Engineer"
    assert (
        candidate.expected_salary == 3500000
    )  # not blanked by a resume without salary
    assert candidate.latest_resume_id == newer.id
    _, total, _ = await db_session.list_candidates(agency.org.id)
    assert total == 1


@pytest.mark.asyncio
async def test_failures_and_deletion(db_session, agency, monkeypatch):
    async def broken_model(*_args):
        raise parsing.ResumeParsingError("No AI model is set up.")

    monkeypatch.setattr(parsing, "ask_model", broken_model)
    failed = await agency.upload()
    assert failed.status == "failed"
    assert "No AI model" in failed.error
    assert failed.candidate_id is None

    with pytest.raises(pipeline.ResumeUploadError, match="not supported"):
        await pipeline.store_uploaded_resume(
            agency.org.id,
            filename="data.xlsx",
            data=b"x",
            uploaded_by=None,
            enqueue=False,
        )
    with pytest.raises(pipeline.ResumeUploadError, match="larger than"):
        await pipeline.store_uploaded_resume(
            agency.org.id,
            filename="big.pdf",
            data=b"0" * (pipeline.MAX_RESUME_BYTES + 1),
            uploaded_by=None,
            enqueue=False,
        )

    async def fake_model(organization_id, text):
        return model_answer(), "test-model"

    monkeypatch.setattr(parsing, "ask_model", fake_model)
    retried = await pipeline.process_resume(agency.org.id, failed.id)
    assert retried.status == "parsed"

    stored_files = len(agency.storage.files)
    assert stored_files == 1
    assert await pipeline.delete_candidate(agency.org.id, retried.candidate_id)
    assert agency.storage.files == {}
    assert await db_session.get_resume(failed.id, agency.org.id) is None


# ---------------------------------------------------------------------------
# HTTP API
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_recruitment_api(
    db_session, async_session, agency, test_client_factory, monkeypatch
):
    async def process_now(resume):
        await pipeline.process_resume(resume.organization_id, resume.id)

    monkeypatch.setattr(pipeline, "enqueue_resume", process_now)

    async with test_client_factory(agency.user) as client:
        response = await client.post(
            "/api/v1/recruitment/resumes",
            files=[
                ("files", ("priya.pdf", make_pdf(RESUME_LINES), "application/pdf")),
                ("files", ("notes.xlsx", b"x", "application/octet-stream")),
            ],
        )
        assert response.status_code == 201, response.text
        body = response.json()
        # Parsing runs inline in this test, so it may already be done.
        assert [r["status"] for r in body["resumes"]] in (["pending"], ["parsed"])
        assert body["errors"][0]["filename"] == "notes.xlsx"

        listing = (
            await client.get(
                "/api/v1/recruitment/candidates",
                params={"skill": ["Python"], "min_years": 5},
            )
        ).json()
        assert listing["total"] == 1
        candidate = listing["candidates"][0]
        assert candidate["full_name"] == "Priya Sharma"
        assert "Python" in candidate["top_skills"]

        detail = (
            await client.get(f"/api/v1/recruitment/candidates/{candidate['id']}")
        ).json()
        assert [job["company"] for job in detail["experiences"]] == ["Infosys", "Wipro"]
        assert detail["resumes"][0]["status"] == "parsed"

        resumes = (
            await client.get(
                "/api/v1/recruitment/resumes", params={"status": ["parsed"]}
            )
        ).json()
        assert resumes["counts"] == {"parsed": 1}
        text = (
            await client.get(
                f"/api/v1/recruitment/resumes/{resumes['resumes'][0]['id']}"
            )
        ).json()
        assert "Infosys" in text["extracted_text"]

        patched = await client.patch(
            f"/api/v1/recruitment/candidates/{candidate['id']}",
            json={
                "current_title": "Engineering Lead",
                "expected_salary": 3500000,
                "salary_currency": "inr",
                "status": "shortlisted",
                "skills": [{"name": "ReactJS"}, {"name": "React"}, {"name": "Go"}],
            },
        )
        assert patched.status_code == 200, patched.text
        patched = patched.json()
        assert patched["current_title"] == "Engineering Lead"
        assert patched["salary_currency"] == "INR"
        assert patched["status"] == "shortlisted"
        assert [s["name"] for s in patched["skills"]] == ["ReactJS", "Go"]
        assert set(patched["edited_fields"]) == {
            "current_title",
            "expected_salary",
            "salary_currency",
            "skills",
        }
        assert (
            patched["field_sources"]["current_title"] == f"recruiter:{agency.user.id}"
        )

        bad = await client.patch(
            f"/api/v1/recruitment/candidates/{candidate['id']}",
            json={"email": "not-an-email"},
        )
        assert bad.status_code == 422

    # Another organization cannot see or change this candidate.
    other_org = OrganizationModel(provider_id=f"recruit-{uuid.uuid4().hex}")
    async_session.add(other_org)
    await async_session.flush()
    outsider = UserModel(
        provider_id=f"recruit-{uuid.uuid4().hex}", selected_organization_id=other_org.id
    )
    async_session.add(outsider)
    await async_session.flush()
    async with test_client_factory(outsider) as client:
        assert (
            await client.get(f"/api/v1/recruitment/candidates/{candidate['id']}")
        ).status_code == 404
        assert (
            await client.delete(f"/api/v1/recruitment/candidates/{candidate['id']}")
        ).status_code == 404
        assert (await client.get("/api/v1/recruitment/candidates")).json()["total"] == 0

    async with test_client_factory(agency.user) as client:
        assert (
            await client.delete(f"/api/v1/recruitment/candidates/{candidate['id']}")
        ).status_code == 204
        assert (
            await client.get(f"/api/v1/recruitment/candidates/{candidate['id']}")
        ).status_code == 404
    assert agency.storage.files == {}


@pytest.mark.asyncio
async def test_model_errors_are_retried_only_when_temporary(monkeypatch):
    import json as _json

    import api.services.configuration.ai_model_configuration as config_module
    import api.services.pipecat.service_factory as factory

    class ServerError(Exception):
        code = 503

    class BadKey(Exception):
        code = 401

    script: list = []

    class FakeLLM:
        async def run_inference(self, context, **kwargs):
            item = script.pop(0)
            if isinstance(item, Exception):
                raise item
            return item

    async def fake_config(organization_id):
        return SimpleNamespace(
            effective=SimpleNamespace(llm=SimpleNamespace(api_key="k", model="m"))
        )

    monkeypatch.setattr(
        config_module, "get_resolved_ai_model_configuration", fake_config
    )
    monkeypatch.setattr(factory, "create_llm_service", lambda *a, **k: FakeLLM())
    monkeypatch.setattr(parsing, "RETRY_DELAY_SECONDS", 0)

    script[:] = [ServerError("busy"), ServerError("busy"), _json.dumps(model_answer())]
    data, model = await parsing.ask_model(1, RESUME_TEXT)
    assert data["full_name"] == "Priya Sharma" and model == "m"

    script[:] = [BadKey("no")]
    with pytest.raises(parsing.ResumeParsingError):
        await parsing.ask_model(1, RESUME_TEXT)
    assert script == []  # a bad key is not retried

    script[:] = [ServerError("busy")] * 3
    with pytest.raises(parsing.ResumeParsingError, match="Retry it"):
        await parsing.ask_model(1, RESUME_TEXT)


def test_jobs_given_only_as_a_length_count_toward_experience():
    answer = model_answer()
    answer["experiences"][1].update(start="", end="", stated_duration_months=30)
    parsed = parsing.build_profile(answer, RESUME_TEXT, TODAY)
    # 2021-01 to today plus the 30 months stated for the undated job.
    dated = parsed.experiences[0]["months"]
    assert parsed.experiences[1]["months"] == 30
    assert parsed.profile["total_experience_months"] == dated + 30
    assert any("only a length" in r for r in parsed.review_reasons)


def test_rate_limit_details_are_read_from_the_error():
    class ClientError(Exception):
        code = 429

    exc = ClientError("429 RESOURCE_EXHAUSTED ... 'retryDelay': '54s' ... FreeTier")
    assert parsing.is_rate_limit(exc)
    assert parsing.retry_after_seconds(exc) == 54
    assert parsing.retry_after_seconds(Exception("nothing")) == 60


@pytest.mark.asyncio
async def test_rate_limited_resume_waits_in_the_queue(db_session, agency, monkeypatch):
    async def limited(*_args):
        raise parsing.ResumeRateLimited(54, "Waiting for the AI model's usage limit")

    queued = []

    async def fake_enqueue(resume, *, defer_seconds=0):
        queued.append((resume.id, defer_seconds))

    monkeypatch.setattr(parsing, "ask_model", limited)
    monkeypatch.setattr(pipeline, "enqueue_resume", fake_enqueue)
    resume = await pipeline.store_uploaded_resume(
        agency.org.id,
        filename="p.pdf",
        data=make_pdf(RESUME_LINES),
        uploaded_by=None,
        enqueue=False,
    )
    waiting = await pipeline.process_resume(agency.org.id, resume.id)
    assert waiting.status == "pending"
    assert "usage limit" in waiting.error
    assert queued and queued[0][0] == resume.id and 54 <= queued[0][1] <= 85

    monkeypatch.setattr(pipeline, "MAX_RATE_LIMIT_WAITS", 1)
    gave_up = await pipeline.process_resume(agency.org.id, resume.id)
    assert gave_up.status == "failed"
    assert "higher limit" in gave_up.error
