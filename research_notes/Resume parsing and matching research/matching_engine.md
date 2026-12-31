# Resume–JD Matching and Ranking Engine (research as of Dec 2026)

## Open-source projects for resume–JD matching

### Takeaway
The best-known open-source project, Resume-Matcher, is a **job-seeker tool** (it tailors your own resume to a JD), not a recruiter-side engine that ranks many candidates. Its parsing and LLM-provider code can be reused, but the multi-candidate ranking engine has to be built from published research components (ConFit, JobBERT, ESCO linkers).

### Cited Findings
- srbhr/Resume-Matcher: you upload a master resume, paste a JD, and it produces a tailored resume, a cover letter and interview prep. It is candidate-side, not recruiter ranking. Stack: FastAPI (Python 3.14+), LiteLLM, Next.js 16/React 19, SQLite by default with optional PostgreSQL via SQLAlchemy 2.0, and Playwright for PDF export. License Apache-2.0, about 29.8k stars, version 1.4, 2,619 commits, 2026 copyright. — [GitHub srbhr/Resume-Matcher](https://github.com/srbhr/Resume-Matcher)
- Resume-Matcher supports Ollama (local) plus OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek and Groq through LiteLLM. — [GitHub srbhr/Resume-Matcher](https://github.com/srbhr/Resume-Matcher)
- ConFit v3 (Columbia/JHU/UCLA/Intellipro, May 2026) is the strongest published open research pipeline found. ConFit v2 does embedding retrieval, then a fine-tuned Qwen3-8B/32B re-ranks the top-20 resumes listwise. The authors link a GitHub repo and promise implementations, baselines, data scripts and dummy data. No code license and no release of trained weights is stated. — [arXiv 2605.09760](https://arxiv.org/html/2605.09760)
- TechWolf JobBERT-v2 is open on Hugging Face (with an ONNX port). It is a sentence-transformer for job-title matching. — [HF TechWolf/JobBERT-v2](https://huggingface.co/TechWolf/JobBERT-v2); [ONNX](https://huggingface.co/onnx-community/JobBERT-v2-ONNX)
- ESCO entity-linking code and benchmark: github.com/mainlp/el_esco. — [arXiv 2401.17979](https://ar5iv.labs.arxiv.org/html/2401.17979)

### Inferences
- Resume-Matcher's stack (FastAPI + SQLAlchemy + Next.js/React 19) matches this repo's stack, so its LiteLLM provider layer and resume-to-JSON prompts are good to borrow (Apache-2.0 allows this with attribution). Its scoring is single-resume, so it cannot serve as the ranking core.
- No maintained, permissively licensed, recruiter-side end-to-end matcher with published evaluation numbers turned up in this research.

### Gaps
- I did not evaluate other GitHub repos (OpenResume, smaller "resume ranker" projects) in depth. Search results were dominated by forks and mirrors of Resume-Matcher.
- The ConFit v3 code license and release status were unverified at time of writing.

## Retrieval pipeline designs (keyword/BM25, dense, hybrid RRF, rerankers, LLM-as-judge)

### Takeaway
Evidence supports a cascade.
1. Hard SQL filters.
2. Hybrid BM25 + dense retrieval fused with RRF, inside Postgres (ParadeDB pg_search + pgvector, or ParadeDB's own vector index).
3. A cross-encoder or small calibrated reranker on the top ~100–200.
4. LLM listwise or rubric scoring on the top ~20, which also produces the explanations.

Fine-tuned 8B rerankers beat prompted frontier LLMs at stage 4.

### Cited Findings
- ConFit v3 on a proprietary recruiting dataset, average of nDCG@10 and Recall@10:
  - ConFit v2 embedding retrieval: 57.32
  - Prompted GPT-5: 61.38
  - Prompted Claude Opus-4.5: 61.65
  - Prompted GPT-4.1: 61.66
  - Fine-tuned Qwen3-8B: 64.62
  - Fine-tuned Qwen3-32B: 65.13 (nDCG@10 61.37)

  — [arXiv 2605.09760](https://arxiv.org/html/2605.09760)
- ConFit v3 method: sliding window (size 4, stride 2, two passes; a second pass helps, more passes give diminishing returns). Training is SFT distillation from Claude Sonnet 4.5, then removal of noisy "hard" windows, then GRPO RL with a relative-nDCG reward. On the public AliYun dataset, nDCG@10 is 82.65 vs 80.28 for ConFit v2. The paper does not evaluate cross-encoders, and it notes that embedding retrieval alone gives no controllability or explainability. — [arXiv 2605.09760](https://arxiv.org/html/2605.09760)
- Malt (freelance marketplace, 850k+ freelancers) distilled Gemini 2.0 Flash scores into a ~45M-parameter student (~135K trainable) using a cross-attention over utterance embeddings. The student scores 1,000 pairs in ~287 ms on precomputed embeddings, vs ~7 min for Qwen3-0.6B and ~13 min for Gemma3-1B. The teacher prompt uses a fixed 0–1 reference scale with labeled levels for calibration. Pairwise-margin + MSE was the best objective (NDCG 0.973, mAP 0.631). Zero-shot Qwen3 was poorly calibrated, giving extreme scores. — [arXiv 2601.10321](https://arxiv.org/html/2601.10321v2)
- Agentic HR paper (arXiv 2603.26710):
  - An LLM builds a 12–20-dimension YAML rubric from the JD and rates each dimension Low/Med/High with justifications.
  - Rankings come from listwise "tournaments" of 5–10 candidates, aggregated with Plackett–Luce and active-learning subset selection.
  - Results: 87% of ratings were within one band of humans, and NDCG@K was ~0.51–0.57.
  - It reports no baselines and no cost or latency figures.

  — [arXiv 2603.26710](https://arxiv.org/html/2603.26710)
- LLM position bias across candidate orderings is a known problem and is the subject of 2026 work on position-robust talent recommendation. — [arXiv 2604.02200](https://arxiv.org/html/2604.02200v1)
- ParadeDB: BM25 and vector scores sit on different scales, so it recommends RRF (sum over branches of weight/(k+rank)). Since v0.27.0 text, vectors and filter fields live in one index, so filters apply before vector scoring. The vector search in its RRF example is marked beta (≥0.25.0). — [ParadeDB hybrid manual](https://paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual); [ParadeDB RRF docs](https://docs.paradedb.com/documentation/hybrid/rrf.md)
- k=60 is the common RRF default in pgvector + BM25 guides. — [Neon guide](https://neon.com/guides/hybrid-search-postgres-bm25-vector-rrf.md)
- Rerankers:
  - bge-reranker-v2-m3 is Apache-2.0 and free to self-host.
  - Jina reranker v3/v3.5 weights are CC BY-NC 4.0, so commercial use needs a license.
  - Cohere Rerank 4 Fast/Pro is reported at about $0.002 and $0.0025 per search, but only by an aggregator; this is unverified on Cohere's own page.

  — [beri.net comparison](https://www.beri.net/article/cohere-vs-voyage-vs-bge-reranker-per-search-vs-per-token-cost-2026); [andrew.ooo](https://andrew.ooo/answers/voyage-rerank-3-vs-cohere-rerank-4-vs-jina-reranker-v3-5-2026/)
- One independent 2026 benchmark scored Cohere-4-Fast 68.4, Jina-v3.5 65.7 and BGE-v2-m3 58.8. The rows were not all run like-for-like, and the meaning of that score column is unclear. — [arXiv 2612.00868](https://arxiv.org/pdf/2612.00868)
- Bias in an LLM hiring pipeline came mainly from the initial **retrieval** stage, not the summarizer. — [arXiv 2501.04316](https://arxiv.org/pdf/2501.04316v1.pdf)

### Inferences
- Recommended cascade and budget. Explanations come only from stage 4, which keeps LLM cost bounded to roughly 20–50 calls per JD (see the gap on cost below).
  - Stage 0: SQL filters (location, work authorization, min years, must-have skill IDs) on Postgres columns or JSONB.
  - Stage 1: BM25 (pg_search) + pgvector ANN, top ~500 each, fused with RRF.
  - Stage 2: bge-reranker-v2-m3, or a Malt-style distilled student, scoring the top 200.
  - Stage 3: an LLM rubric judge on the top 20–50 with randomized order or pairwise/windowed passes to reduce position bias.
- A path to ConFit-level quality: log recruiter decisions plus LLM-judge labels, then distill into a self-hosted Qwen3-8B listwise reranker. This removes per-query API cost and beat the frontier LLMs in ConFit v3.
- Because bias originates in retrieval, fairness checks must cover stage 1 recall, not only final scores.

### Gaps
- I found no reliable head-to-head latency numbers for pg_search+pgvector at the 1M-resume scale. Benchmark this internally.
- I could not compute LLM-judge cost per JD from primary pricing pages (provider prices not fetched). Calculate it from current price sheets.
- There is no published resume-specific comparison of cross-encoder vs LLM reranker.

## Embedding models for resumes/jobs

### Takeaway
For a self-hosted default, use **BGE-M3** (MIT, 1024-d, 8192 tokens, 100+ languages, dense+sparse+multi-vector) or **Qwen3-Embedding** (Apache-2.0, 0.6B/4B/8B; the 8B scored 70.58 on MTEB multilingual). Add **JobBERT** for title normalization. For an API option, OpenAI text-embedding-3-small at $0.02/M tokens is negligible in cost.

### Cited Findings
- BGE-M3: MIT license, 1024 dimensions, 8192-token max, 100+ languages, supports dense, sparse (lexical) and ColBERT multi-vector retrieval. — [HF BAAI/bge-m3](https://huggingface.co/BAAI/bge-m3)
- BGE-M3 hosted on OpenRouter costs about $0.01/M tokens. — [OpenRouter](https://openrouter.ai/models/baai/bge-m3)
- Qwen3-Embedding: Apache-2.0, sizes 0.6B/4B/8B. The 8B scored 70.58 on MTEB multilingual and ranked #1 as of 5 June 2025 (point-in-time). One catalog lists the 0.6B at 64.33. — [Qwen3 Embedding report](https://arxiv.org/html/2506.05176v3); [Qwen blog](https://qwenlm.github.io/blog/qwen3-embedding); [Accenture catalog](https://sdk.airefinery.accenture.com/distiller/model_catalog/Embedding/Qwen/Qwen3-Embedding-0.6B/)
- Qwen3 also released rerankers in the same report. — [arXiv 2506.05176](https://arxiv.org/html/2506.05176v3)
- OpenAI text-embedding-3-small costs $0.02 per 1M input tokens, with an ~8,191-token input limit. — [OpenAI model page](https://developers.openai.com/api/docs/models/text-embedding-3-small)
- TechWolf JobBERT-v2 is fine-tuned from all-mpnet-base-v2 on ~5.58M job-title/skill pairs, outputs 1024-d embeddings, and is English only. A third party reports 0.6457 MAP on TalentCLEF. JobBERT-v3 extends to EN/DE/ES/ZH. — [HF card](https://huggingface.co/TechWolf/JobBERT-v2/raw/main/README.md); [arXiv 2505.24640](https://arxiv.org/html/2505.24640v1); [arXiv 2507.21609](https://arxiv.org/html/2507.21609v1); [PromptLayer](https://www.promptlayer.com/models/jobbert-v2)
- ConFit v2, a domain-tuned resume/job embedding, is the retrieval baseline that ConFit v3 builds on. — [arXiv 2605.09760](https://arxiv.org/html/2605.09760)

### Inferences
- Embed sections separately rather than one whole-resume vector: a summary vector, one vector per job (title + responsibilities) and a skills vector. Match JD requirements against job-level vectors to measure *relevant* experience. Malt's utterance-level approach supports this granularity.
- Cost check: 1M resumes × ~1.5k tokens is about 1.5B tokens, about $30 with text-embedding-3-small. That is computed from the cited price; self-hosting is chosen for data residency, not cost.
- The JobBERT-v2 license was not confirmed. Check the HF card before commercial use.

### Gaps
- I did not verify current MTEB numbers or prices for Cohere embed v4, Voyage, nomic-embed, e5 and jina-embeddings-v3/v4. Jina models are generally CC BY-NC (verify).
- I found no public benchmark of general embeddings on resume–JD retrieval specifically.
- I did not retrieve LinkedIn or Indeed engineering-blog primary sources in this pass.

## Structured/weighted scoring, skill normalization, relevant experience

### Takeaway
Use an LLM to extract structured requirements from the JD (must-have vs nice-to-have skills, min years per skill or role, seniority, industry, education, location, salary band). Normalize skills and titles to ESCO, which is free and multilingual, by entity linking. Apply must-haves and hard constraints as gates or multiplicative penalties, then combine soft sub-scores with tunable weights. LLM rubric scoring per dimension (Low/Med/High plus justification) supplies the explanation.

### Cited Findings
- An ESCO skill linking benchmark exists: BLINK beats GENRE on strict accuracy, GENRE wins on accuracy@k. — [arXiv 2401.17979](https://ar5iv.labs.arxiv.org/html/2401.17979)
- Zero-shot LLM pipeline against ESCO: synthetic training data for all ESCO skills, a retriever, then an LLM re-ranker. It needs no human annotation. — [arXiv 2307.03539](https://arxiv.org/pdf/2307.03539)
- Dec 2025: for occupation extraction, sentence linking works best; for skill extraction, entity linking works best. Reported SOTA on the Green et al. benchmark, covering ESCO occupations/skills and EQF qualification levels. — [arXiv 2512.03195](https://arxiv.org/html/2512.03195v1)
- LELA, an LLM-based entity linker, matches classical approaches on ESCO, and many mentions have no taxonomy counterpart. — [arXiv 2601.05192](https://arxiv.org/pdf/2601.05192)
- Rubric scoring: an LLM produces a 12–20-dimension rubric from the JD and rates each dimension with evidence-citing justifications. — [arXiv 2603.26710](https://arxiv.org/html/2603.26710)
- Calibrated LLM scoring uses a fixed 0–1 reference scale with labeled levels in the prompt. — [arXiv 2601.10321](https://arxiv.org/html/2601.10321v2)
- LLM-generated fine-grained JDs combined with role-aware mixtures of experts improved talent search ranking (EMNLP 2025 Industry). — [arXiv 2512.00004](https://arxiv.org/abs/2512.00004v1)

### Inferences
Proposed scoring design (my synthesis, not sourced from a single paper).

**Stored per candidate:**
- Normalized skill IDs (ESCO URI).
- Per-skill evidence, i.e. which job used the skill, with dates, so you get `skill_months`.
- Per-job ESCO occupation, seniority level, industry (e.g. NACE/ISIC code), plus company and tenure.
- Highest EQF level.

**Gates (fail means excluded or flagged, never silently dropped):**
- Missing a must-have skill, after synonym/graph expansion through ESCO "related skills".
- Relevant years below min − tolerance.
- Hard location or work-authorization mismatch.

**Soft score:** S = Σ wᵢ·sᵢ over the following sub-scores, with default weights tuned later from recruiter feedback:

| Sub-score | Default weight |
|---|---|
| must-have coverage | 0.25 |
| preferred-skill coverage | 0.10 |
| relevant experience | 0.20 |
| title/role similarity | 0.15 |
| industry match | 0.08 |
| career progression | 0.07 |
| education | 0.05 |
| location/salary fit | 0.05 |
| semantic similarity | 0.05 |

How the inputs are computed:
- Relevant experience is a saturating function of months on jobs whose occupation embedding is close to the target role, not total years.
- Title/role similarity uses JobBERT.
- Career progression is the seniority slope from title normalization.

**Final ranking:** blend S with the LLM-judge or reranker score.

**Output per candidate:**
- `score`
- `strengths[]` (evidence lines quoted from the resume)
- `missing[]` (unmet must-haves and preferred skills)
- `explanation`, generated by the LLM from the structured sub-scores so it stays consistent with the numbers

Store sub-scores for audit.

### Gaps
- I found no source on O*NET or Lightcast taxonomy APIs, licensing or pricing in this pass. Lightcast Open Skills has historically been free with registration (verify).
- I found no published, validated weight set for resume-matching sub-scores. Weights must be learned or tuned from labeled data.

## Bias, fairness, explainability, legal, evaluation

### Takeaway
LLM and embedding screening shows measurable race and gender bias in name-swap audits. Strip names, photos, age, gender, nationality and similar fields before embedding or judging, and audit selection rates. Legally:
- EU AI Act Annex III recruitment systems are high-risk. A provisional May 2026 deal moved those obligations from 2 Aug 2026 to 2 Dec 2027; final adoption still needs verifying.
- NYC LL144 requires an annual independent bias audit and candidate notice, with fines up to $1,500 per violation per day, and enforcement scrutiny increased after the Dec 2025 state audit.

### Cited Findings
- Wilson & Caliskan (UW, 2024) tested 3 embedding/LLM models across 9 occupations and 120 names. Male/female names were selected at equal rates in only 37% of tests, Black/white names in only 6.3%. The systems never preferred perceived Black male names over white male names. — [UW News](https://www.washington.edu/news/2024-10-31/ai-bias-resume-screening-race-gender); [arXiv 2407.20371](https://arxiv.org/html/2407.20371v1); [Brookings](https://www.brookings.edu/articles/gender-race-and-intersectional-bias-in-ai-resume-screening-via-language-model-retrieval)
- Across 12 models, explicit gender/race bias was reduced but implicit bias about educational background remained significant. — [arXiv 2504.01420](https://arxiv.org/pdf/2504.01420v1)
- FAIRE benchmark (2025): bias persists in both direct scoring and ranking setups. — [arXiv 2503.19182](https://arxiv.org/pdf/2503.19182v1)
- Bias in an LLM retrieval+summarization hiring pipeline came mostly from retrieval. — [arXiv 2501.04316](https://arxiv.org/pdf/2501.04316v1.pdf)
- Malt measured small gender recall gaps (0.005 with historical labels, 0.010 with LLM-teacher labels) and calls the check preliminary. — [arXiv 2601.10321](https://arxiv.org/html/2601.10321v2)
- EU AI Act: the Digital Omnibus provisional agreement (7 May 2026) defers Annex III standalone high-risk obligations to 2 Dec 2027 (from 2 Aug 2026). Formal adoption is pending as of that article. — [Hogan Lovells](https://www.hlc.com/en/publications/eu-legislators-agree-to-delay-for-highrisk-ai-rules)
- If the Omnibus were not adopted before 2 Aug 2026, the original timeline would apply. — [DLA Piper, 30 Jun 2026](https://knowledge.dlapiper.com/dlapiperknowledge/globalemploymentlatestdevelopments/2026/The-Digital-AI-Omnibus-Proposed-deferral-of-high-risk-AI-obligations-under-the-AI-Act)
- Providers must register in the EU high-risk database even if they consider themselves exempt. — [Pinsent Masons](https://www.pinsentmasons.com/en-gb/out-law/news/rules-high-risk-ai-delayed-under-eu-omnibus-deal)
- The high-risk category covers AI used in employment decisions. — [Cooley](https://www.cooley.com/news/insight/2025/2025-11-24-eu-ai-act-proposed-digital-omnibus-on-ai-will-impact-businesses-ai-compliance-roadmaps)
- NYC LL144: an AEDT may not be used without a bias audit within one year, a public audit summary and candidate notices. The NY State Comptroller (2 Dec 2025) found DCWP enforcement "ineffective", and DCWP agreed to adopt most recommendations. — [NY OSC](https://www.osc.ny.gov/state-agencies/audits/2025/12/02/enforcement-local-law-144-automated-employment-decision-tools)
- Penalties of up to $1,500 per violation per day, and stricter enforcement is expected. — [DLA Piper Jan 2026](https://www.dlapiper.com/en/insights/publications/2026/01/critical-audit-of-nyc-ai-hiring-law-signals-increased-risk-for-employers)
- Published LL144 audits are incomplete evaluations of algorithmic bias. — [arXiv 2406.01399](https://arxiv.org/html/2406.01399v1)
- Evaluation practice in the literature:
  - nDCG@10 and Recall@10 on labeled job→resume relevance sets. ConFit uses ~58k proprietary labels and the public AliYun 2019 set (~22k labels). — [arXiv 2605.09760](https://arxiv.org/html/2605.09760)
  - NDCG vs human rankings and agreement within one rating band. — [arXiv 2603.26710](https://arxiv.org/html/2603.26710)
  - Calibration vs teacher (MAE, Wasserstein). — [arXiv 2601.10321](https://arxiv.org/html/2601.10321v2)

### Inferences
- Redact PII and protected attributes before embedding and LLM judging: name, photo, gender, age/DOB, marital status, nationality, religion, and graduation years used as age proxies. Keep contact data in a separate table that is joined only after ranking, so the voice agent can still call.
- Log every ranking with JD version, model versions, sub-scores and explanation. This supports the EU AI Act's human-oversight and logging duties and LL144 audits.
- Compute selection-rate impact ratios per demographic only where self-reported data exists. Run name-swap counterfactual tests in CI.
- Keep a human recruiter as decision-maker; the system only shortlists. Treat shortlists sent to the voice agent as a downstream automated step that also needs notice.
- Evaluation plan:
  1. Build a gold set of ~50–100 JDs × 20–50 candidates, graded 0–3 by recruiters.
  2. Track nDCG@10, Recall@50 (retrieval stage) and must-have precision.
  3. Add implicit feedback (shortlist, call outcome, hire) from the voice-agent pipeline as ongoing labels.

### Gaps
- Final Official Journal adoption of the AI Act Omnibus was not confirmed. Verify on EUR-Lex.
- The exact LL144 impact-ratio calculation rules (DCWP final rules) were not retrieved in this pass. They are known to be selection-rate ratios per sex and race/ethnicity category vs the most-selected category (verify against the DCWP rules).
- Other jurisdictions (Colorado AI Act, Illinois HB 3773, India DPDP for an India-based recruiter) were not researched.
