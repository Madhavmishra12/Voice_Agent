"""Measure how accurately resumes are read, field by field.

Step 1, parse a folder of resumes (nothing is saved to the database):

    python scripts/resume_accuracy.py run --org 1 --input ~/resumes --out ~/resume-check

  This writes, in --out:
    results.json    everything read from each resume
    checklist.csv   one row per resume and field, for a person to check

Step 2, open checklist.csv (Excel, Numbers, Google Sheets). For each row put
"y" in the `correct` column when the value is right, "n" when it is wrong or
missing something, and leave it empty when you did not check it. Optionally
type the right value in `correct_value`. Save it as CSV.

Step 3, score it:

    python scripts/resume_accuracy.py score --out ~/resume-check

To compare PDF readers, run twice into different folders, e.g.
    ... run --reader auto --out ~/check-auto   and   ... run --reader docling --out ~/check-docling

  This prints accuracy per field and writes accuracy.md.

Run from the repository root with the venv active and api/.env loaded:
    source venv/bin/activate && set -a && source api/.env && set +a
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import json
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

FIELDS = [
    "full_name",
    "email",
    "phone",
    "current_title",
    "current_company",
    "current_location",
    "total_experience",
    "jobs",
    "responsibilities",
    "skills",
    "education",
    "certifications",
    "industries",
    "preferred_locations",
    "salary",
    "notice_period",
]


def _years(months):
    return "" if months is None else f"{months / 12:.1f} years"


def _checklist_values(parsed) -> dict[str, str]:
    p = parsed.profile
    jobs = [
        f"{j['title']} @ {j['company']} ({j['start_date'] or '?'} to {'present' if j['is_current'] else j['end_date'] or '?'})"
        for j in parsed.experiences
    ]
    salary = []
    if p["current_salary"]:
        salary.append(f"current {p['current_salary']:,.0f}")
    if p["expected_salary"]:
        salary.append(f"expected {p['expected_salary']:,.0f}")
    if salary and p["salary_currency"]:
        salary.append(f"{p['salary_currency']}/{p['salary_period'] or '?'}")
    return {
        "full_name": p["full_name"],
        "email": p["email"] or "",
        "phone": p["phone"] or "",
        "current_title": p["current_title"],
        "current_company": p["current_company"],
        "current_location": p["current_location"],
        "total_experience": _years(p["total_experience_months"]),
        "jobs": " | ".join(jobs),
        "responsibilities": f"{sum(len(j['responsibilities']) for j in parsed.experiences)} items across {len(jobs)} jobs",
        "skills": ", ".join(s["name"] for s in parsed.skills[:25]),
        "education": " | ".join(
            ", ".join(
                x
                for x in [
                    e["degree"],
                    e["field_of_study"],
                    e["institution"],
                    str(e["end_year"] or ""),
                ]
                if x
            )
            for e in parsed.education
        ),
        "certifications": " | ".join(c["name"] for c in parsed.certifications),
        "industries": ", ".join(p["industries"]),
        "preferred_locations": ", ".join(p["preferred_locations"]),
        "salary": " ".join(salary),
        "notice_period": ""
        if p["notice_period_days"] is None
        else f"{p['notice_period_days']} days",
    }


async def run(org_id: int, input_dir: Path, out_dir: Path, limit: int | None) -> None:
    from api.services.recruitment import extraction, parsing

    files = sorted(
        f
        for f in input_dir.iterdir()
        if f.is_file() and extraction.is_supported(f.name)
    )[: limit or None]
    if not files:
        sys.exit(f"No supported resume files in {input_dir}")
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"Reading {len(files)} resumes with org {org_id}'s AI model...")
    print(
        "Capabilities:",
        extraction.capabilities(),
        "| PDF reader:",
        extraction.pdf_reader_choice(),
    )

    results, rows = [], []
    for index, path in enumerate(files, start=1):
        record = {"file": path.name}
        started = time.monotonic()
        try:
            extracted = await asyncio.to_thread(
                extraction.extract_resume_text, str(path), path.name
            )
            record["extraction"] = extracted.as_dict()
            record["extract_seconds"] = round(time.monotonic() - started, 2)
            model_start = time.monotonic()
            data, model = await parsing.ask_model(org_id, extracted.text)
            parsed = parsing.build_profile(data, extracted.text)
            record.update(
                model=model,
                parse_seconds=round(time.monotonic() - model_start, 2),
                review_reasons=parsed.review_reasons,
                profile=parsed.profile,
                experiences=parsed.experiences,
                education=parsed.education,
                certifications=parsed.certifications,
                skills=parsed.skills,
                text=extracted.text,
            )
            for field, value in _checklist_values(parsed).items():
                rows.append(
                    {
                        "file": path.name,
                        "field": field,
                        "parsed_value": value,
                        "correct": "",
                        "correct_value": "",
                    }
                )
            status = (
                f"ok ({record['extraction']['method']}, {record['parse_seconds']}s)"
            )
        except (extraction.ResumeExtractionError, parsing.ResumeParsingError) as exc:
            record["error"] = str(exc)
            rows.append(
                {
                    "file": path.name,
                    "field": "(could not read)",
                    "parsed_value": str(exc),
                    "correct": "",
                    "correct_value": "",
                }
            )
            status = f"FAILED: {exc}"
        results.append(record)
        print(f"[{index}/{len(files)}] {path.name}: {status}")

    (out_dir / "results.json").write_text(
        json.dumps(results, indent=2, ensure_ascii=False, default=str)
    )
    with open(out_dir / "checklist.csv", "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=["file", "field", "parsed_value", "correct", "correct_value"],
        )
        writer.writeheader()
        writer.writerows(rows)
    failed = sum(1 for r in results if "error" in r)
    times = [
        r["extract_seconds"] + r["parse_seconds"]
        for r in results
        if "parse_seconds" in r
    ]
    print(f"\nRead {len(results) - failed}/{len(results)} resumes", end="")
    print(f", {sum(times) / len(times):.1f}s each on average." if times else ".")
    print(
        f"Check the values in {out_dir / 'checklist.csv'}, then run: score --out {out_dir}"
    )


def score(out_dir: Path) -> None:
    path = out_dir / "checklist.csv"
    with open(path, newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    tally = defaultdict(lambda: [0, 0])
    unreadable = {r["file"] for r in rows if r["field"] == "(could not read)"}
    for row in rows:
        mark = (row.get("correct") or "").strip().lower()
        if row["field"] == "(could not read)" or mark not in {
            "y",
            "yes",
            "n",
            "no",
            "1",
            "0",
        }:
            continue
        tally[row["field"]][1] += 1
        if mark in {"y", "yes", "1"}:
            tally[row["field"]][0] += 1
    if not tally:
        sys.exit("No rows are marked yet: put y or n in the `correct` column.")
    files = {r["file"] for r in rows}
    lines = [
        "# Resume reading accuracy",
        "",
        f"{len(files)} resumes, {len(unreadable)} could not be read.",
        "",
        "| Field | Correct | Checked | Accuracy |",
        "|---|---|---|---|",
    ]
    total_ok = total = 0
    for field in [f for f in FIELDS if f in tally] + [
        f for f in tally if f not in FIELDS
    ]:
        ok, checked = tally[field]
        total_ok, total = total_ok + ok, total + checked
        lines.append(f"| {field} | {ok} | {checked} | {ok / checked:.0%} |")
    lines.append(
        f"| **All fields** | {total_ok} | {total} | **{total_ok / total:.0%}** |"
    )
    wrong = [
        r for r in rows if (r.get("correct") or "").strip().lower() in {"n", "no", "0"}
    ]
    if wrong:
        lines += [
            "",
            "## Wrong values",
            "",
            "| File | Field | Read as | Should be |",
            "|---|---|---|---|",
        ]
        lines += [
            f"| {r['file']} | {r['field']} | {r['parsed_value'][:80]} | {(r.get('correct_value') or '')[:80]} |"
            for r in wrong
        ]
    report = "\n".join(lines) + "\n"
    (out_dir / "accuracy.md").write_text(report)
    print(report)


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="command", required=True)
    run_cmd = sub.add_parser("run", help="parse a folder of resumes")
    run_cmd.add_argument(
        "--org", type=int, required=True, help="organization id whose AI model to use"
    )
    run_cmd.add_argument(
        "--input", type=Path, required=True, help="folder of resume files"
    )
    run_cmd.add_argument(
        "--out", type=Path, required=True, help="folder for results and checklist"
    )
    run_cmd.add_argument(
        "--limit", type=int, default=None, help="only the first N files"
    )
    run_cmd.add_argument(
        "--reader",
        choices=["auto", "docling", "basic"],
        default=None,
        help="PDF reader to use (default: RESUME_PDF_READER or auto)",
    )
    score_cmd = sub.add_parser("score", help="score a filled-in checklist")
    score_cmd.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "run":
        if args.reader:
            os.environ["RESUME_PDF_READER"] = args.reader
        if not os.getenv("DATABASE_URL"):
            sys.exit("Load api/.env first: set -a && source api/.env && set +a")
        asyncio.run(
            run(args.org, args.input.expanduser(), args.out.expanduser(), args.limit)
        )
    else:
        score(args.out.expanduser())


if __name__ == "__main__":
    main()
