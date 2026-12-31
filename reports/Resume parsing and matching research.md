# Build the resume engine, benchmark against Affinda

Build it yourselves, inside the existing platform. Assemble it from permissively licensed open-source parts plus a cheap LLM, and use Affinda's published price list as the "buy" benchmark to beat. No open-source project today offers a maintained, recruiter-side engine that parses and ranks many candidates. The best-known one, Resume-Matcher, is a tool that helps a single job seeker tailor their own resume. The parts that do exist are strong, though. Docling (MIT) handles layout-aware text extraction, PaddleOCR (Apache-2.0) reads scanned pages, LLM schema extraction scores about **0.95 F1** against **0.76–0.82 for a commercial parser** in a 2025 benchmark, BGE-M3 or Qwen3 produce embeddings, ESCO supplies a free multilingual skill taxonomy, and pgvector 1.0 on the Postgres 17 you already run handles semantic search. By my estimate, LLM parsing with a cheap-tier model costs about **$1,100 per million resumes, or about $550 with batch pricing**. Affinda's verified rate is about $21,000 per million hosted, or $18,000 self-hosted. The commercial parsers don't remove the hardest work either: most return parsed fields only, so the matching engine has to be built whichever way you go. Several things need care. The repo's MinIO image is pulled from Dograh's container registry, which breaks your "no Dograh" rule. Several attractive components carry AGPL or restrictive model licenses. And automated candidate ranking counts as regulated "high-risk" AI under the EU AI Act and is covered by NYC Local Law 144, so bias controls and audit logging belong in the first design, not a later retrofit.

## Commercial parsers cost 15–20x more per resume and still leave matching to you

On the vendor side, pricing is opaque in most places. **Affinda is the only dedicated resume parser with a full, verifiable price list.** Self-serve is $0.10 per document. Hosted annual plans fall to $21,000 for 1.2M documents (about $0.0175 each) and $48,000 for 5M. Self-hosted plans for data-residency needs run $18,000 for 1.2M and $34,000 for 5M ([Affinda](https://www.affinda.com/resume-parser/pricing/)). Affinda lists GDPR compliance, SOC 2 and ISO 27001:2022. Regional hosting and on-premise deployment are paid add-ons on its general Extract product ([Affinda pricing](https://www.affinda.com/pricing)).

Textkernel (which absorbed Sovren), RChilli, DaXtra and HireAbility all quote only by request ([Textkernel](https://textkernel.com/products-solutions/parser/pricing), [RChilli](https://www.rchilli.com/pricing)). Secondary figures put RChilli near $150 per 1,000 credits at list price and Eden AI's provider pass-through rates at $0.045–$0.10 per file ([Eden AI](https://www.edenai.co/post/best-resume-parser-apis)).

One strategic fact stands out. **Bullhorn, an ATS vendor, acquired Textkernel**, so building on Textkernel puts a core capability in the hands of a potential competitor ([Staffing Industry Analysts](https://www.staffingindustry.com/news/global-daily-news/bullhorn-acquires-textkernel-provider-ai-recruiting-tools)). No independent cross-vendor accuracy benchmark exists. Every vendor accuracy claim is marketing.

The cloud document-AI services are cheap, but they solve a different problem. AWS Textract Detect Text and Google Document AI OCR both cost **$1.50 per 1,000 pages**. They return text and layout, not resume fields ([AWS](https://aws.amazon.com/textract/pricing/), [Google](https://cloud.google.com/document-ai/pricing)).

The build path's marginal cost is dominated by the LLM call. That is my estimate: about 3,500 input and 1,500 output tokens per resume at the prices below ([Anthropic](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing), [Google](https://aistudio.google.com/docs/pricing)).

| Option | Cost per 1M resumes | Notes |
|---|---|---|
| Claude Haiku 5.5 / gpt-6-luna (batch) | ~$550 | $0.10/$0.50 per M tokens; batch is 50% off |
| gemini-2.5-flash-lite | ~$950 | Paid tier only. Free-tier content is used to train Google's products |
| Claude Sonnet 5.6 (escalation tier) | ~$22,000 | Use only for resumes that fail validation |
| Affinda hosted / self-hosted | $21,000 / $18,000 | Verified list price, parsing only |
| Eden AI → SenseLoaf / Affinda | ~$45,000 / ~$70,000 | Secondary pricing |
| RChilli at list | ~$150,000 | Secondary pricing; volume quotes likely lower |

The parsing cost difference is real but modest in absolute terms, so the cost argument alone doesn't settle build vs buy. Four things tip it toward building. Matching has to be built either way. Your stack (FastAPI, Postgres/pgvector, Redis/ARQ) already contains most of the infrastructure. Self-hosting keeps candidate PII under your control. And a vendor's opaque parse can't easily feed the grounded, explainable scoring a voice-agent workflow needs. The honest counter-argument is time to market. An Affinda trial (1,000 free documents in 14 days) gives a working parser on day one and an accuracy baseline your own pipeline must beat.

## A layered extraction pipeline beats every single tool

The evidence favors layers over any single parser. The strongest data point is an October 2025 Alibaba study ([arXiv 2510.09722](https://arxiv.org/html/2510.09722v1)). Adding layout awareness took Claude-4 from **0.919 to 0.959 F1** on real resumes. In that pipeline, the PDF text layer is merged with OCR, and a YOLO layout model, fine-tuned on about 500 resumes, rebuilds reading order for the roughly 20% of resumes with multi-column layouts. On long-text fields such as responsibilities, the naive approach scored 0.548 against 0.854 for the full pipeline. A grounding step made the LLM return line ranges rather than generated text, then re-extracted the original text from those lines. That step alone was worth about 8 points. A Qwen3-0.6B model fine-tuned on 15.5k resumes reached **0.964 F1 at 1.54 s per resume**, beating every frontier model tested. Classic NLP (PaddleNLP) scored about 0.49–0.52. The Careerflow ResumeBench leaderboard tells the same story: frontier LLMs and agentic extractors cluster around 85–87 Field-F1 ([Careerflow ResumeBench](https://huggingface.co/datasets/Careerflow/ResumeBench)).

Getting text out of the file comes first, and multi-column layouts are the main failure mode. In one test, two of three extractors lost both jobs from a two-column resume ([Our Code World](https://ourcodeworld.com/articles/read/6417/index.html)). The independent OpenDataLoader benchmark points to a clear default ([opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)).

| Extractor | Overall | Reading order | Speed (s/page) | License |
|---|---|---|---|---|
| Docling | 0.882 | 0.898 | 0.76 | MIT |
| PyMuPDF4LLM | 0.732 | 0.885 | 0.09 | AGPL or paid Artifex |
| Unstructured hi_res | 0.841 | — | 3.0 | Apache-2.0 |
| MinerU | 0.831 | — | 5.96 | Custom, Apache-based |
| MarkItDown | 0.589 | — | 0.11 | MIT |

**Docling is the right default.** It is MIT-licensed, runs on CPU and accepts PDF, DOCX, images and email files ([Docling](https://raw.githubusercontent.com/docling-project/docling/main/README.md)). PyMuPDF4LLM is eight times faster, but it is AGPL, so it fits only if you buy an Artifex license ([PyMuPDF](https://pymupdf.readthedocs.io/en/latest/_sources/about.rst)). MarkItDown has no heading recognition and breaks tables ([yage.ai](https://yage.ai/share/markitdown-survey-en-20260412.md)), so keep it as an Office-format fallback at most. Marker's code is now Apache-2.0, but its **model weights need a paid license once you pass $5M in revenue or funding** ([Marker](https://raw.githubusercontent.com/datalab-to/marker/master/README.md)). The same applies to Surya's OCR weights. Legacy .doc and .rtf files aren't in Docling's input list, so they need a LibreOffice-headless or unoserver sidecar that converts them to DOCX first ([Haystack](https://docs.haystack.deepset.ai/docs/libreofficefileconverter)).

For scanned resumes, use **PaddleOCR PP-OCRv5/v6 (Apache-2.0) as the CPU default**. Its multilingual model covers 109 languages, including Devanagari, Tamil, Telugu and Arabic ([PaddleOCR](https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/README.md)). Tesseract is the lightweight fallback: about 0.16 s per page against 4.9 s for PaddleOCR in one small test, but less complete ([Codesota](https://codesota.com/ocr/best-for-python)). For hard scans and phone photos, an optional GPU worker running PaddleOCR-VL-1.8 processes **4.34 pages/s on one A100** ([arXiv 2612.04209](https://arxiv.org/abs/2612.04209)). olmOCR-2 claims **under $200 per million pages** on L40S-class GPUs ([arXiv 2502.18443](https://arxiv.org/html/2502.18443v2)). Even if every scanned page went to Gemini Flash-Lite, that would cost about $0.21 per 1,000 pages ([estimate](https://the-rogue-marketing.github.io/cheaper-invoice-parser-gemini-ocr-vs-textract/)). Extraction is therefore not the cost driver at any scale. I estimate the Docling path for 1M two-page resumes at about 420 CPU-hours, roughly a day on 16 ARQ workers.

The open-source resume-specific parsers are mostly dead ends. pyresparser (GPL-3.0, last push 2023) and OpenResume (AGPL-3.0, last push 2024) are copyleft and stale. hxu296/nlp-resume-parser has no license at all, so it can't legally be reused ([pyresparser](https://github.com/OmkarPathak/pyresparser), [open-resume](https://github.com/xitanggg/open-resume)). The resume-NER models on Hugging Face are tiny community uploads with a few hundred downloads each ([HF](https://huggingface.co/models?search=resume-ner)). What deserves reuse is generic tooling:

- **Instructor or PydanticAI (MIT)** for schema-validated LLM output ([Instructor](https://github.com/567-labs/instructor), [PydanticAI](https://github.com/pydantic/pydantic-ai)).
- **LangExtract (Apache-2.0)**, which ties every extraction to a character offset in the source and drops anything ungrounded ([LangExtract](https://github.com/google/langextract)).
- **phonenumbers** and **email-validator** for deterministic contact parsing ([phonenumbers](https://github.com/daviddrysdale/python-phonenumbers)).
- **dateparser** for re-deriving dates, so total experience is computed in code rather than by LLM arithmetic ([dateparser](https://github.com/scrapinghub/dateparser)).

**Resume-Matcher (Apache-2.0, ~29.8k stars, active)** runs FastAPI plus LiteLLM, close to your stack, and is a good reference for provider wiring and prompts. It is still a candidate-side tool, not a ranking core ([Resume-Matcher](https://github.com/srbhr/Resume-Matcher)).

For skill normalization, **ESCO is the safe choice.** It has 13,939 skills and 3,039 occupations in 28 languages, and the Commission Decision governing it allows free reuse "for any purpose" with attribution ([ESCO](https://esco.ec.europa.eu/en/about-esco/faq)). Lightcast's free tier is a personal, non-transferable license capped at about 50 calls, so it isn't viable without a paid contract ([Lightcast](https://legal.lightcast.io/lightcast-legal/open-terms-of-use)).

Some requested fields are a known gap. No source reports extraction accuracy for salary or notice period, and these fields are usually missing from resumes. That gap is exactly what the voice agent's screening call fills.

## Matching works best as a four-stage cascade that ends in an LLM judge

No open-source project ranks many candidates against a job description with published evaluation numbers. The engine has to be built from research components, and the research agrees on a cascade:

1. Hard SQL filters.
2. Hybrid keyword plus vector retrieval.
3. A cheap reranker.
4. An LLM rubric judge on the top 20–50, which also writes the explanations.

The strongest evidence comes from ConFit v3 ([arXiv 2605.09760](https://arxiv.org/html/2605.09760)). On a recruiting dataset, embedding retrieval alone scored 57.3. Prompted GPT-5 and Claude Opus 4.5 scored about 61.4–61.7 as listwise rerankers. **Fine-tuned Qwen3-8B and 32B models scored 64.6 and 65.1**, beating the frontier models. The practical lesson is to start with a prompted LLM judge and log recruiter decisions, then distill a self-hosted reranker once labels accumulate.

Malt's production work shows that distillation can be extremely cheap. Gemini Flash scores were distilled into a ~45M-parameter student that scores 1,000 pairs in **287 ms**, against about 7 minutes for Qwen3-0.6B. A fixed, labeled 0–1 reference scale in the teacher prompt fixed calibration ([arXiv 2601.10321](https://arxiv.org/html/2601.10321v2)).

Keyword and Boolean search stay inside Postgres. Built-in `ts_rank` ignores corpus statistics, so it can't weight rare terms higher. A BM25 extension fixes that. Fuse the BM25 and vector result lists with Reciprocal Rank Fusion (k=60) in one SQL query ([ParadeDB](https://paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual)). Recruiter-style Boolean strings ("java AND (spring OR micronaut) NOT intern") map onto `websearch_to_tsquery` over a GIN index. For the reranker stage, **bge-reranker-v2-m3 is Apache-2.0**. Jina's rerankers are CC BY-NC, so they can't be used commercially without a license ([beri.net](https://www.beri.net/article/cohere-vs-voyage-vs-bge-reranker-per-search-vs-per-token-cost-2026)).

For embeddings, the self-hosted default is **BGE-M3** (MIT, 1024 dimensions, 8192 tokens, 100+ languages, dense plus sparse output) ([HF](https://huggingface.co/BAAI/bge-m3)). The alternative is **Qwen3-Embedding** (Apache-2.0; the 8B model scored 70.58 on multilingual MTEB) ([arXiv 2506.05176](https://arxiv.org/html/2506.05176v3)). Add TechWolf **JobBERT** for job-title similarity ([HF](https://huggingface.co/TechWolf/JobBERT-v2)). The API route, OpenAI text-embedding-3-small at $0.02 per million tokens ([OpenAI](https://developers.openai.com/api/docs/models/text-embedding-3-small)), would embed a million resumes for about $30, so choose self-hosting for data residency, not cost. Embed each job entry separately rather than the whole resume as one vector. That lets "relevant years" be computed from months spent in roles semantically close to the target, rather than total years.

Scoring should gate first and weight second. An LLM turns the job description into must-have skills, nice-to-have skills, minimum years, seniority, industry, education, location and salary band. Missing a must-have skill (after ESCO synonym expansion) or a hard location mismatch flags the candidate rather than silently dropping them. A weighted sum then combines the soft sub-scores. Reasonable starting weights are must-have coverage 0.25, relevant experience 0.20, title similarity 0.15, preferred skills 0.10, industry 0.08, career progression 0.07, and 0.05 each for education, location/salary and raw semantic similarity. **No published weight set exists**, so these must be tuned against recruiter feedback.

The LLM judge rates 12–20 rubric dimensions from Low to High, each with evidence quoted from the resume. One study found **87% of such ratings within one band of human raters** ([arXiv 2603.26710](https://arxiv.org/html/2603.26710)). Those ratings directly supply the strengths, missing requirements and explanation fields the brief asks for. LLMs show position bias, so randomize candidate order or use sliding windows. At Haiku-tier prices, judging 50 candidates costs about $0.03 per job description by my estimate; at Sonnet-tier prices it costs about $0.65.

**Bias is measurable and largely comes from retrieval.** In a University of Washington audit, embedding and LLM screeners chose Black-associated and white-associated names at equal rates in only 6.3% of tests ([UW News](https://www.washington.edu/news/2024-10-31/ai-bias-resume-screening-race-gender)). Another study found that bias in an LLM hiring pipeline came mainly from the retrieval stage, not the summarizer ([arXiv 2501.04316](https://arxiv.org/pdf/2501.04316v1.pdf)). So strip names, photos, age, gender and nationality before embedding and judging, and keep contact details in a separate table that is joined only after ranking. EU AI Act obligations for recruitment systems were provisionally pushed to **2 December 2027** ([Hogan Lovells](https://www.hlc.com/en/publications/eu-legislators-agree-to-delay-for-highrisk-ai-rules)). NYC LL144 requires annual bias audits and candidate notice, with fines of up to $1,500 per violation per day ([DLA Piper](https://www.dlapiper.com/en/insights/publications/2026/01/critical-audit-of-nyc-ai-hiring-law-signals-increased-risk-for-employers)). Log the job-description version, model versions, sub-scores and explanation for every ranking from day one.

## Postgres with pgvector carries millions of resumes without a separate vector database

Your existing `pgvector/pgvector:pg17` container is enough for this scale. **pgvector 1.0.0 (released 2026-12-08)** turns on iterative index scans by default. That fixes "overfiltering", where a filter matching 10% of rows used to leave only about 4 usable results. Release 0.8.3 also fixed an HNSW corruption bug that occurred during vacuum ([CHANGELOG](https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md), [AWS](https://aws.amazon.com/blogs/database/supercharging-vector-search-performance-and-relevance-with-pgvector-0-8-0-on-amazon-aurora-postgresql)). Measured on 1M × 1536-dimension vectors, storing them as `halfvec` **halved the HNSW index to 3.9 GB with identical recall** (99.6% at ef_search=200) ([Jonathan Katz](https://jkatz05.com/post/postgres/pgvector-scalar-binary-quantization/)).

Scaling that figure, 1024-dimension halfvec needs about 1.3 GB of index per million vectors. One million candidates with 5–15 section vectors each comes to roughly 13–20 GB, which stays RAM-resident on a 64–128 GB instance. Beyond about 50M vectors, pgvectorscale's StreamingDiskANN is the stay-in-Postgres option. A vendor benchmark reported 471 QPS against Qdrant's 41 at 99% recall on 50M vectors, though Qdrant had better tail latency ([Tiger Data](https://www.tigerdata.com/blog/pgvector-vs-qdrant)). Every scale benchmark here is vendor-run, so measure on your own corpus.

The BM25 choice is a licensing decision. ParadeDB **pg_search is AGPL-3.0** unless you buy its Enterprise edition ([ParadeDB](https://docs.paradedb.com/deploy/enterprise)). Tiger Data's **pg_textsearch uses the permissive PostgreSQL License**, reached v1.0 in April 2026 and supports PG 17 ([PostgreSQL.org](https://www.postgresql.org/about/news/pg_textsearch-v10-3264)). Neither runs on Amazon RDS, so keep the self-managed Postgres on EC2 your compose files already assume. Start with pg_textsearch and tsvector/GIN. Use `pg_trgm` for fuzzy company and skill matching.

Duplicate detection runs in layers:

- **At ingest, synchronous:** a SHA-256 of the file bytes and of the normalized text, plus E.164 phone numbers and normalized emails, each behind a unique index per organization.
- **Near-duplicates, as a job:** MinHash LSH via datasketch, which has a Redis-backed option ([Yorko](https://yorko.github.io/2023/practical-near-dup-detection)).
- **Periodic batch:** entity resolution with Splink on DuckDB, which links about 5M records on a 16 GB laptop ([Splink](https://moj-analytical-services.github.io/splink/topic_guides/splink_fundamentals/backends/backends.html)). In one bank study Splink over-matched, with 60–76.5% precision ([arXiv 2508.03767](https://arxiv.org/pdf/2508.03767)), so its merges need human confirmation.

Incremental indexing comes almost free. HNSW needs no training, so each ARQ job (ingest → extract → parse → normalize → embed → index → dedup) inserts rows that update the indexes transactionally ([pgvector](https://github.com/pgvector/pgvector)). When you change embedding model, build a new embeddings table with `CREATE INDEX CONCURRENTLY` and swap reads over, rather than updating vectors in place, which causes table bloat ([ClickHouse](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)).

Store original files in S3 or MinIO, never in Postgres. Keep an immutable `resume_version` with the full parse as JSONB, and make typed tables (experience, candidate skills with months of use, education) the source for filtering. Put organization_id first in every index.

Privacy rules shape the schema. India's DPDP Rules were notified on 14 November 2025 with an 18-month phase-in ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)). France's CNIL treats 2 years after last contact as the default ceiling for keeping unsuccessful candidates ([Baker McKenzie](https://connectontech.bakermckenzie.com/?p=119)). The design therefore needs a consent table with separate purposes for storing, matching and voice contact, a `retention_until` field, and an erasure job that reaches embeddings, the Redis cache, S3 versions and voice-call recordings.

Independently of this feature, both compose files pull MinIO from **`dograhai/minio`** (docker-compose.yaml line 62, via `${REGISTRY:-dograhai}`). That violates the no-Dograh constraint. Replace it with upstream MinIO or native S3 on AWS.

## Recommended stack and how it hands off to the voice agent

Build this as a module of the existing platform, not as a new project. It reuses the same Postgres, Redis/ARQ workers, storage and organization model, and the voice agent needs direct database access to shortlists and candidate records anyway.

| Layer | Adopt | Avoid or defer |
|---|---|---|
| File conversion | Docling (MIT); LibreOffice/unoserver sidecar for .doc/.rtf | PyMuPDF4LLM without an Artifex license; Marker/Surya weights in production |
| OCR | PaddleOCR PP-OCRv5/v6 on CPU, Tesseract fallback; optional PaddleOCR-VL GPU worker | API OCR without consent and a data processing agreement |
| Field extraction | Instructor/PydanticAI with LangExtract-style grounding; Haiku 5.5 / gpt-6-luna batch by default, Sonnet on validation failure; local Qwen via vLLM for privacy-sensitive tenants | GPL/AGPL/unlicensed parser repos; free LLM tiers |
| Normalization | ESCO in pgvector plus a tech-skill alias table; dateparser; phonenumbers | Lightcast without a contract |
| Embeddings | BGE-M3 or Qwen3-Embedding at 1024-d halfvec; JobBERT for titles | Jina models (non-commercial license) |
| Search | pgvector 1.0 HNSW + pg_textsearch BM25 + RRF; tsvector for Boolean queries | A dedicated vector DB or OpenSearch below ~50M vectors |
| Ranking | SQL gates → bge-reranker-v2-m3 → LLM rubric judge; later a distilled Qwen3-8B | Raw cosine similarity as the final score |
| Dedup | SHA-256 + email/phone unique keys; MinHash LSH; Splink batch with human review | Automatic merges |
| Benchmark | Affinda trial plus Careerflow ResumeBench and 100–200 in-house labeled resumes | Vendor accuracy claims |

The voice-agent hand-off follows from this design. Fields that resumes rarely contain (current and expected salary, notice period, interest, verified skill depth) should be modeled as `unverified` or `missing` in the schema. The matcher's `missing[]` list then becomes the screening call's question plan. The call's structured outcome writes back as a new, source-tagged candidate fact that the next ranking uses. Recruiter shortlists and call outcomes become the labels for tuning weights and for distilling the reranker. Before any outbound call, record consent to be contacted, and treat recordings as candidate PII subject to the same retention and erasure rules.

## Conclusion

The research changes the framing of the decision. Parsing is close to a solved commodity: a grounded LLM pipeline on open-source extraction matches or beats commercial parsers for about a dollar per thousand resumes. The work that differentiates the product is matching, explanation and the feedback loop, and no vendor or repository delivers those for a recruiter workflow. So the build is less about writing a parser than about owning the data flywheel. Every recruiter shortlist and every voice-agent screening call becomes a training label that commercial APIs never see, and that label set is the path to the fine-tuned reranker that outperformed frontier LLMs in the ConFit results.

The main risks are not technical. They are license traps (AGPL pg_search and PyMuPDF, Marker's model weights, Jina's non-commercial rerankers), the Dograh MinIO image already in the repo, and regulatory exposure for automated ranking. These should be settled first, alongside a 100–200-resume gold set and an Affinda trial to provide the accuracy baseline. Some numbers are still unverified for your setting and need measuring on your own data: real per-resume token counts, the share of scanned resumes, BM25 and vector latency at 1M+ candidates, and the final adoption of the EU AI Act deferral.
