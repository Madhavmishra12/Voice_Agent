# Open-source, NLP-based and LLM-based resume parsing (as of 2026-12-29)

Scope: what a team can reuse to extract structured candidate data (contacts, total experience, employment history, titles, responsibilities, skills, education, certifications, domain, location, salary, notice period) inside an existing self-hosted FastAPI + PostgreSQL/pgvector + Redis/ARQ platform. GitHub numbers were pulled live through the GitHub API on 2026-12-29 (stars / last push / SPDX license). No Dograh service is involved in any option below.

## Q1. Which GitHub resume parser repositories are worth using, and what is their status?

### Takeaway
The classic resume-specific parsers (pyresparser, nlp-resume-parser, perminder-klair/resume-parser) are abandoned (last push 2022-2023) and copyleft or unlicensed, so treat them as references only. The healthy, permissively licensed building blocks are generic. Use document converters (Docling, MarkItDown, Marker, Unstructured, MinerU) to turn files into text. Use LLM extraction frameworks (Instructor, PydanticAI, Outlines, LangExtract) to produce structured fields. Resume-Matcher (Apache-2.0) is the only actively maintained resume-specific project with a FastAPI/LLM stack close to ours.

### Cited Findings
**Resume-specific repositories**

| Repo | Stars | Last push | License | Approach / status |
|---|---|---|---|---|
| OmkarPathak/pyresparser | 959 | 2023-09-13 | GPL-3.0 | spaCy + NLTK rules. Abandoned, and GPL is copyleft. |
| xitanggg/open-resume | 9,041 | 2024-10-29 | AGPL-3.0 | Client-side TypeScript heuristic PDF parser: read-pdf, then group text items into lines, then group lines into sections, then extract from sections. Stale, and AGPL is a strong copyleft. |
| srbhr/Resume-Matcher | 29,767 | 2026-12-28 | Apache-2.0 | Active (v1.4). FastAPI with Python 3.14+, LiteLLM, Next.js 16, SQLite or PostgreSQL. Accepts PDF/DOCX uploads; its ATS check uses pdfminer. Supports Ollama locally, or OpenAI/Anthropic/Gemini/OpenRouter/DeepSeek/Groq through API keys. |
| perminder-klair/resume-parser | 148 | 2022-12-07 | MIT | Abandoned. |
| hxu296/nlp-resume-parser | 275 | 2023-06-17 | none stated | Abandoned. No license, so it cannot legally be reused. |

Sources: GitHub API for each repo ([pyresparser](https://github.com/OmkarPathak/pyresparser), [open-resume](https://github.com/xitanggg/open-resume), [Resume-Matcher](https://github.com/srbhr/Resume-Matcher), [perminder-klair/resume-parser](https://github.com/perminder-klair/resume-parser), [hxu296/nlp-resume-parser](https://github.com/hxu296/nlp-resume-parser)). The Resume-Matcher stack and providers come from its [README](https://github.com/srbhr/Resume-Matcher). The OpenResume parser file layout comes from the [repo's src/app/lib/parse-resume-from-pdf](https://github.com/xitanggg/open-resume/tree/main/src/app/lib/parse-resume-from-pdf).

**Document-to-text / layout conversion (format coverage: PDF, DOC/DOCX, scans)**

| Repo | Stars | Last push | License |
|---|---|---|---|
| microsoft/markitdown | 205,251 | 2026-12-14 | MIT — [GitHub](https://github.com/microsoft/markitdown) |
| docling-project/docling | 72,561 | 2026-12-28 | MIT — [GitHub](https://github.com/docling-project/docling) |
| opendatalab/MinerU | 88,889 | 2026-12-29 | NOASSERTION (custom license; check it before commercial use) — [GitHub](https://github.com/opendatalab/MinerU) |
| datalab-to/marker | 41,373 | 2026-12-28 | Apache-2.0 code (check the model weights' license separately) — [GitHub](https://github.com/datalab-to/marker) |
| Unstructured-IO/unstructured | 16,050 | 2026-12-29 | Apache-2.0 — [GitHub](https://github.com/Unstructured-IO/unstructured) |
| explosion/spacy-layout | 915 | 2026-03-27 | MIT (Docling wrapped as spaCy Docs) — [GitHub](https://github.com/explosion/spacy-layout) |
| PaddlePaddle/PaddleOCR | 95,140 | 2026-12-03 | Apache-2.0 — [GitHub](https://github.com/PaddlePaddle/PaddleOCR) |
| tesseract-ocr/tesseract | 78,152 | 2026-12-29 | Apache-2.0 — [GitHub](https://github.com/tesseract-ocr/tesseract) |

**LLM structured-extraction frameworks**

| Repo | Stars | Last push | License |
|---|---|---|---|
| 567-labs/instructor | 14,229 | 2026-12-22 | MIT — [GitHub](https://github.com/567-labs/instructor) |
| pydantic/pydantic-ai | 22,002 | 2026-12-29 | MIT — [GitHub](https://github.com/pydantic/pydantic-ai) |
| dottxt-ai/outlines | 16,075 | 2026-12-01 | Apache-2.0 (constrained decoding for local models) — [GitHub](https://github.com/dottxt-ai/outlines) |
| google/langextract | 40,086 | 2026-12-23 | Apache-2.0 — [GitHub](https://github.com/google/langextract) |
| BerriAI/litellm | 66,350 | 2026-12-29 | NOASSERTION (core MIT plus an enterprise directory; verify) — [GitHub](https://github.com/BerriAI/litellm) |
| vllm-project/vllm | 99,821 | 2026-12-29 | Apache-2.0 — [GitHub](https://github.com/vllm-project/vllm) |
| ollama/ollama | 191,809 | 2026-12-29 | MIT — [GitHub](https://github.com/ollama/ollama) |

- LangExtract ties each extraction to its character span in the source text. Extractions that cannot be located in the source get no span and can be filtered out. It handles long documents with chunking, parallel processing and multiple passes. Providers are Gemini, OpenAI (including the Batch API) and local Ollama, plus a plugin system. It is "not an officially supported Google product" — [LangExtract README](https://github.com/google/langextract)

### Inferences
- Resume-Matcher is a reasonable code reference for how to wire LiteLLM and Ollama into a FastAPI resume flow, and Apache-2.0 allows reuse. Its README does not document a parsing schema, so plan to define our own Pydantic schema rather than adopt theirs.
- Avoid embedding GPL or AGPL code (pyresparser, OpenResume) in a commercially distributed or hosted product unless the team accepts the copyleft obligations. AGPL covers network use.
- For DOC (legacy Word), none of the sources above confirmed native support. LibreOffice headless conversion to DOCX or PDF is the usual route (unverified here).

### Gaps
- No published accuracy figures exist for pyresparser, OpenResume or Resume-Matcher parsing. The supported languages of each parser were not documented in the material I read.
- Resume-Matcher's internal parsing code and schema were not inspected; the README does not describe them.

## Q2. NLP approaches: NER models, datasets, skill taxonomies

### Takeaway
The resume-NER models on Hugging Face are small community fine-tunes with low adoption. They are unsuitable as a primary engine but usable as a cheap fallback or skill tagger. GLiNER/GLiNER2 (Apache-2.0) and NuExtract 2.0 (MIT) are better local options. For skill normalization, ESCO is the safest choice for commercial use: free reuse for any purpose, 28 languages. The free Lightcast Open Skills tier is restricted, and commercial use likely needs a paid license.

### Cited Findings
- Top resume-NER models by downloads are tiny community uploads: manishiitg/resume-ner (219 downloads), oksomu/resume-ner (175), and yashpwr/resume-ner-bert-v2 (148 downloads, 17 likes, Apache-2.0, trained on dataturks-resume-ner and resume-corpus, last modified 2025-08-07) — [Hugging Face models API](https://huggingface.co/models?search=resume-ner)
- Small generative extractors exist: nimendraai/NuExtract-tiny-Resume-Data-Extractor and thrinath25/qwen2.5-0.5b-resume-parser — [Hugging Face](https://huggingface.co/models?search=resume)
- numind/NuExtract-2.0-8B is a generic structured-extraction model under an MIT license — [Hugging Face](https://huggingface.co/numind/NuExtract-2.0-8B)
- GLiNER: urchade/GLiNER (4,417 stars, Apache-2.0, active 2026-12-24) and fastino-ai/GLiNER2 (2,568 stars, Apache-2.0, active 2026-12-23) — [GLiNER](https://github.com/urchade/GLiNER), [GLiNER2](https://github.com/fastino-ai/GLiNER2)
- spaCy is active: 34,181 stars, MIT, last push 2026-12-25 — [GitHub](https://github.com/explosion/spaCy)
- **Datasets:**
  - Careerflow/ResumeBench (CC-BY-4.0): 300 curated resumes (837 pages): 138 real anonymized, 9 handwritten, 153 synthetic. English only. 14 scored JSON-schema sections, deterministic Field-F1 scoring. Only a 20-document test split is public; the full set requires an access request. — [HF dataset card](https://huggingface.co/datasets/Careerflow/ResumeBench)
  - opensporks/resumes (CC0-1.0), d4rk3r/resumes-raw-pdf (MIT), Avik812/Resume_Dataset (CC-BY-2.0). md-zain/resume-parser-dataset and cnamuangtoun/resume-job-description-fit list no license tag. — [Hugging Face datasets API](https://huggingface.co/datasets?search=resume)
  - jjzha/jobbert_skill_extraction is a skill-span dataset with no license tag on the API — [HF](https://huggingface.co/datasets/jjzha/jobbert_skill_extraction)
  - EMNLP 2025 "ResumeBench" (Ling et al.; a different project from Careerflow's): 2,500 synthetic resumes, 50 templates, 30 career fields, 5 languages, 24 LLMs evaluated. The dataset link and license were not shown on the Anthology page — [ACL Anthology](https://aclanthology.org/2025.emnlp-main.1626)
  - JobHop v2: LLM extraction over about 440k pseudonymized multilingual resumes from the Flemish public employment service, coded to ESCO — [CEUR-WS](https://ceur-ws.org/Vol-4356/paper6.pdf) (search snippet only)
- **ESCO:** Under Commission Decision 2011/833/EU it "can be downloaded, used, reproduced and reused for any purpose and by any interested party free of charge". Attribution is required and modified versions must be flagged. v1.2.1 (Dec 2025) has 3,039 occupations and 13,939 skills in 28 languages. Downloads are CSV/ODS/TTL; the ESCO API software is EUPL 1.2 — [ESCO FAQ](https://esco.ec.europa.eu/en/about-esco/faq), [ESCO download](https://esco.ec.europa.eu/en/use-esco/download), [datahub](https://datahub.io/commons/esco)
- **Lightcast Open Skills:** 33,000+ skills and 75,000+ titles. Free API access is aimed at nonprofit and public-good use and is limited to about 50 skill-extraction calls; sources disagree on whether that is per month or per year. The Open Terms of Use (updated 2025-07-14) grant a "personal ... non-transferable, non-sublicensable" license — [Lightcast free API docs](https://docs.lightcast.io/lightcast-api/docs/free-api-access), [Lightcast FAQ](https://lightcast.io/open-skills/faqs), [Open Terms](https://legal.lightcast.io/lightcast-legal/open-terms-of-use)

### Inferences
- Recommended normalization: embed ESCO skill labels plus their alternative labels (multilingual) in pgvector, and map each LLM-extracted skill to its nearest ESCO concept, with an alias table for tech skills ESCO lacks. Use Lightcast only after a commercial agreement.
- O*NET was not researched in this pass; it is generally public-domain US government data (unverified here).

### Gaps
- No credible published F1 for the Hugging Face resume-NER models was found; their model cards were not inspected in depth.
- O*NET licensing and skill counts were not verified.

## Q3. LLM structured extraction: accuracy, tokens, cost, hallucination, dates, multilingual

### Takeaway
On benchmarks, LLM extraction clearly beats classic NLP pipelines and is competitive with commercial parsers. With a layout-aware pipeline, frontier LLMs reach about 0.95 F1, against 0.49-0.52 for PaddleNLP and 0.76-0.82 for a commercial parser. A fine-tuned Qwen3-0.6B reached 0.964 F1 on real resumes at about 1.5 s per resume. At current prices, the cheap tier (Claude Haiku 5.5, gpt-6-luna, Gemini 2.5 Flash-Lite) costs about $1,000 per million resumes, or about $500 with batch. Frontier models cost $11k-$44k per million.

### Cited Findings
**Accuracy evidence**
- arXiv 2510.09722 (Oct 2025, Alibaba), overall F1:

  | System | SynthResume F1 | RealResume F1 | Latency |
  |---|---|---|---|
  | Bello (commercial parser) | 0.762 | 0.817 | |
  | PaddleNLP | 0.523 | 0.492 | about 21-22 s |
  | Claude-4 naive (OCR text) | 0.927 | 0.919 | |
  | Claude-4 with layout pipeline | 0.946 | 0.959 | 4.6-5.0 s |
  | GPT-4o pipeline | 0.952 | 0.954 | |
  | Gemini-2.5-flash pipeline | 0.951 | 0.954 | |
  | Qwen3-14B | 0.908 | 0.912 | |
  | Qwen3-4B | 0.885 | 0.869 | |
  | Qwen3-0.6B base | 0.645 | 0.641 | |
  | Qwen3-0.6B-SFT (trained on 15.5k resumes) | 0.917 | 0.964 | 1.54 s |

  About 20% of resumes use multi-column, non-linear layouts. On long-text fields (responsibilities), naive Claude-4 scored 0.548 F1 against 0.854 with the pipeline. The code and data release is promised but not confirmed, and RealResume is private. — [arXiv 2510.09722](https://arxiv.org/html/2510.09722v1)
- Careerflow ResumeBench v1.0 leaderboard (Field F1): LlamaParse Extract Agentic Plus 87.16, Reducto Deep Extract 85.55, LlamaParse Agentic 85.55, Claude Opus 4.8 85.51, Gemini 3.5 Flash 85.45; the lowest was GLM 5.3 Flash at 58.85 (18 systems). v2.0 scores are pending — [HF](https://huggingface.co/datasets/Careerflow/ResumeBench)
- EMNLP 2025 ResumeBench findings: GPT-4o struggles with cross-language structural alignment, smaller models scale inconsistently, code-specialized LLMs underperform general models, and "JSON output improves schema compliance but does not resolve semantic ambiguity" — [ACL Anthology](https://aclanthology.org/2025.emnlp-main.1626)

**Hallucination controls with evidence**
- arXiv 2510.09722 has the LLM return line-index ranges instead of generated text, re-extracts the original text from those indices, and drops entities whose key fields are not found in the source. Removing the post-processor cut long-text accuracy from 0.858 to 0.781 — [arXiv](https://arxiv.org/html/2510.09722v1)
- LangExtract source grounding gives each extraction a character offset and filters out ungrounded extractions — [README](https://github.com/google/langextract)

**Current prices (USD per 1M tokens, retrieved 2026-12-29)**
- Anthropic ([pricing doc](https://platform.claude.com/docs/en/about-claude/pricing)):

  | Model | Input | Output | Batch |
  |---|---|---|---|
  | Claude Haiku 5.5 (prompts up to 100k tokens) | $0.10 | $0.50 | $0.05 / $0.25 |
  | Claude Sonnet 5.6 | $2 | $10 | $1 / $5 |
  | Claude Opus 5.6 | $4 | $20 | $2 / $10 |
  | Claude Haiku 4.5 | $1 | $5 | |

  The Batch API is 50% off. Claude 4.7+ models use a tokenizer that produces about 30% more tokens for the same text. Prompt caching reads cost 0.05-0.1x input. US-only inference costs 1.1x.
- OpenAI ([pricing](https://developers.openai.com/api/docs/pricing)):

  | Model | Input | Output | Batch |
  |---|---|---|---|
  | gpt-6-luna | $0.10 | $0.50 | $0.05 / $0.25 |
  | gpt-6.1-terra | $1 | $5 | |
  | gpt-6.2-sol | $2 | $10 | |
  | gpt-5.4-nano | $0.20 | $1.25 | |
  | gpt-5.4-mini | $0.75 | $4.50 | |
  | gpt-4o-mini | $0.15 | $0.60 | |
  | gpt-4o | $2.50 | $10 | |

  Batch is 50% off.
- Google ([AI Studio pricing](https://aistudio.google.com/docs/pricing)):

  | Model | Input | Output |
  |---|---|---|
  | gemini-2.5-flash-lite | $0.10 | $0.40 |
  | gemini-3.1-flash-lite | $0.25 | $1.50 |
  | gemini-3.5-flash-lite | $0.30 | $2.50 |
  | gemini-3.8-flash, through 2026-12-31 | $0.75 | $3.75 |
  | gemini-3.8-flash, from 2027-01-01 | $1.50 | $7.50 |
  | gemini-3.1-pro-preview (prompts up to 200k tokens) | $2 | $12 |

  Batch is 50% off. Free-tier content is used to improve products; paid-tier content is not.

**Cost per resume (Inference: my calculation, not a sourced figure)**
Assumptions: a 2-page resume is about 2,500 tokens, the system prompt, JSON schema and tool overhead about 1,000, so 3,500 input tokens; the JSON output is about 1,500 tokens. Add about 30% on Claude 4.7+ tokenizers.

| Model | $/resume | $/1M resumes | Batch $/1M |
|---|---|---|---|
| Claude Haiku 5.5 | 0.0011 | 1,100 | 550 |
| gpt-6-luna | 0.0011 | 1,100 | 550 |
| gemini-2.5-flash-lite | 0.00095 | 950 | 475 |
| gpt-4o-mini | 0.0014 | 1,425 | 713 |
| gpt-5.4-nano | 0.0026 | 2,575 | 1,288 |
| gemini-3.5-flash-lite | 0.0048 | 4,800 | 2,400 |
| gemini-3.8-flash (2026 price) | 0.0083 | 8,250 | 4,125 |
| gemini-3.8-flash (2027 price) | 0.0165 | 16,500 | 8,250 |
| gpt-6.1-terra | 0.011 | 11,000 | 5,500 |
| Claude Sonnet 5.6 | 0.022 | 22,000 | 11,000 |
| Claude Opus 5.6 | 0.044 | 44,000 | 22,000 |

### Inferences
- **Date normalization and total experience:** have the LLM output raw date strings plus ISO `YYYY-MM` and an `is_current` flag. Re-parse them deterministically in Python with dateparser (BSD-3, active — [GitHub](https://github.com/scrapinghub/dateparser)), merge overlapping intervals, and compute total experience in code rather than trusting the LLM's arithmetic. This applies the arXiv paper's principle of not trusting generated values that can be re-derived from the source.
- **Multilingual:** frontier and mid-tier hosted models handle many languages, but the EMNLP benchmark shows cross-language structure alignment is a weak point. Keep the output schema in English with language-independent codes (ISO dates, ISO country codes, ESCO URIs).
- **Self-hosted route:** Qwen3-class models via vLLM or Ollama with Outlines or JSON-schema constrained decoding keep resumes on-premises. Zero-shot small models score poorly (0.6B base: 0.64 F1); 14B is about 0.91. Fine-tuning on a few thousand labelled resumes can match frontier quality per arXiv 2510.09722. GPU hosting cost was not researched.

### Gaps
- No published per-resume token counts were found; the figures above are assumptions.
- No source gave a field-level accuracy split for salary or notice period. These fields are usually absent from resumes and may need the voice-agent screening step instead.
- Self-hosted GPU throughput and cost per million resumes were not sourced.

## Q4. Recommended hybrid approach and supporting evidence

### Takeaway
Evidence supports a layered pipeline. The best-scoring systems, and the arXiv ablations, combine layout-aware text extraction, LLM schema extraction with grounding and post-validation, deterministic parsing for contacts and dates, and taxonomy normalization. Pure NER pipelines lag far behind, and naive LLM-on-OCR loses about 30 F1 points on long-text fields.

### Cited Findings
- Layout-aware parsing (PDF text fusion plus a layout regenerator for multi-column resumes) raised Claude-4 from 0.919 to 0.959 F1. Removing either component cut long-text accuracy by more than 10 points — [arXiv 2510.09722](https://arxiv.org/html/2510.09722v1)
- The paper's post-processing grounding check is worth about 8 points on long-text fields — [arXiv](https://arxiv.org/html/2510.09722v1)
- Deterministic libraries for contact fields: python-phonenumbers (Apache-2.0, active 2026-12-27) and email-validator (Unlicense) — [phonenumbers](https://github.com/daviddrysdale/python-phonenumbers), [email-validator](https://github.com/JoshData/python-email-validator)
- "JSON output improves schema compliance but does not resolve semantic ambiguity" — [ACL Anthology](https://aclanthology.org/2025.emnlp-main.1626)

### Inferences
Proposed pipeline, with each component's license:
1. **Ingest:** compute a SHA-256 of the file for exact-duplicate detection. Convert DOC to DOCX or PDF with LibreOffice. Run Docling (MIT) or MarkItDown (MIT) to produce layout-preserving Markdown. Fall back to OCR with PaddleOCR or Tesseract (Apache-2.0) when there is no text layer.
2. **Rules:** regex plus phonenumbers and email-validator for email, phone, LinkedIn/GitHub URLs, and, where present, salary and notice-period patterns.
3. **LLM:** a Pydantic schema through Instructor or PydanticAI, called via LiteLLM (or the team's existing provider layer). Run it as an ARQ background job. Use the Batch API for bulk imports and a cheap model by default (Haiku 5.5, gpt-6-luna or Gemini Flash-Lite), escalating to Sonnet/GPT-terra class on validation failure. For privacy-sensitive tenants, use local Qwen via vLLM or Ollama with Outlines.
4. **Validate and ground:** every extracted company, title and date must appear in the source text (LangExtract-style offsets or fuzzy matching); drop or flag anything ungrounded. Compute dates and total experience in code.
5. **Normalize:** map skills and occupations to ESCO through pgvector nearest-neighbour search plus an alias table. Normalize locations to place IDs.
6. **Evaluate:** run Careerflow ResumeBench (CC-BY-4.0, public test split) plus 100-200 in-house labelled resumes before choosing a model.

**Privacy and licensing:**
- Resumes are personal data (GDPR, India's DPDP Act). Sending them to external APIs requires a DPA, attention to data residency (Anthropic `inference_geo` at 1.1x), and no free tiers: Gemini's free tier uses content to improve products.
- Self-hosted models avoid the transfer but add GPU operations.
- Avoid GPL/AGPL parsers and unlicensed repos. Check the licenses of MinerU and LiteLLM's enterprise directory, and the weights of Marker/Surya.
- No component above calls Dograh.

### Gaps
- No head-to-head benchmark of Docling vs. MarkItDown vs. Marker specifically on resumes was found.
- Commercial parser APIs (Affinda, Textkernel, RChilli, HireAbility, Sovren) were outside this researcher's scope and were not priced here.
