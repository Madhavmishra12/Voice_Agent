# Database and Search Architecture for a Million-Scale Resume Database (late 2026)

Context checked in the repo: the stack already runs `pgvector/pgvector:pg17` (docker-compose.yaml line 17, docker-compose-local.yaml line 3), `redis:7`, and MinIO. pgvector is already used: `api/db/models.py:1884` has `embedding = Column(Vector(1536))` for knowledge-base documents (migration `api/alembic/versions/dc33eef8dabe_add_document_tables.py`). **Side finding relevant to the "no Dograh" constraint:** both compose files pull MinIO from `dograhai/minio:2026.09.22` (docker-compose.yaml line 62 uses `${REGISTRY:-dograhai}`). That is a Dograh container-registry dependency, and it should be replaced with an upstream or self-built MinIO image (or with AWS S3 itself on AWS).

## 1. pgvector at scale: HNSW vs IVFFlat, memory, quantization, filtered search, pgvectorscale, benchmarks

### Takeaway
pgvector (now 1.0.0, released 2026-12-08) with an HNSW index on `halfvec` comfortably covers 1M to about 10M resume or chunk embeddings on a single, well-sized Postgres node. Iterative index scans for filtered search are now on by default. pgvectorscale's StreamingDiskANN is the next step when RAM becomes the limit. Published benchmarks show no need for a dedicated vector database at this scale, though they are vendor-run.

### Cited Findings
**Versions and features**
- pgvector 1.0.0 was released 2026-12-08. It turns iterative index scans on by default for HNSW, sets IVFFlat's default probes to `sqrt(lists)`, adds async I/O and vacuum progress for indexes, reduces HNSW vacuum memory and drops Postgres 13 and 14. 0.8.0 (2024-10-30) introduced iterative scans and better filter cost estimation. 0.7.0 (2024-04-29) added `halfvec`, `sparsevec`, `binary_quantize` and bit indexing. 0.8.3 (2026-06-17) fixed "possible HNSW index corruption during vacuuming", and 0.8.4 fixed `hnsw graph not repaired`. These are reasons to run at least 0.8.4, preferably 1.0.x. — [pgvector CHANGELOG](https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md)
- Index dimension limits: `vector` up to 2,000, `halfvec` up to 4,000, `bit` up to 64,000, and `sparsevec` up to 1,000 non-zero elements. — [pgvector README](https://github.com/pgvector/pgvector)
- HNSW gives a better speed/recall tradeoff than IVFFlat, at the cost of slower builds and more memory, and it needs no training data. IVFFlat builds faster and uses less memory but has lower query performance. It must be created after the data is loaded (lists = rows/1000 up to 1M rows, or sqrt(rows) above that). — [pgvector README](https://github.com/pgvector/pgvector)
- HNSW builds are much faster when the graph fits in `maintenance_work_mem`. Parallel build workers default to 2 (`max_parallel_maintenance_workers`). In Docker, `--shm-size` must be at least `maintenance_work_mem`, or parallel builds fail. Start `shared_buffers` at about 25% of RAM. — [pgvector README](https://github.com/pgvector/pgvector)

**Memory and build-time numbers**
- On 1M x 1536-dim vectors (dbpedia-openai, AWS r7gd.16xlarge, HNSW m=16, ef_construction=256), the HNSW index on `vector` was 7,734 MB and took 377 s to build. As `halfvec` it was 3,867 MB and took 163 s, with identical recall (96.8% at ef_search=40, 99.6% at ef_search=200) and slightly higher QPS (578 vs 567). — [Jonathan Katz, pgvector scalar/binary quantization](https://jkatz05.com/post/postgres/pgvector-scalar-binary-quantization/)
- Binary quantization on the same 1M x 1536 dataset gave a 473 MB index (16x smaller) that built in 187 s. Without re-ranking, recall was poor (66.8%). With re-ranking against the full vectors it reached 99.0% recall at ef_search=200 (222 QPS vs 156). On 960-dim GIST and 128-dim SIFT it was unusable, with 0% and 15.7% recall. The author recommends halfvec as "the clear winner", with binary quantization only for high-dimensional embeddings with good bit diversity, always re-ranked and with recall measured. — [Jonathan Katz](https://jkatz05.com/post/postgres/pgvector-scalar-binary-quantization/)
- A vendor estimate (ClickHouse, a competitor) puts a realistic HNSW footprint at 1536-dim float32 at about 20-25 KB per vector "with common settings". That implies about 20-25 GB for 1M vectors and about 200-250 GB for 10M. Its rough bands are: around 1M, naive setups work; around 10M, quantization, partitioning and memory tuning matter; near 100M, reconsider in-memory HNSW; beyond 1B, pure Postgres is often not the cheapest design. — [ClickHouse engineering guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres). Note that Katz's measured 7.7 GB per 1M x 1536 index is far smaller than this estimate. The ClickHouse figure seems to count table storage, TOAST and headroom as well. Treat it as an upper bound.

**Filtered search**
- Overfiltering: with ef_search=40 and a filter matching 10% of rows, an HNSW query returns roughly 4 usable results. Iterative scans keep scanning until enough rows pass the filter. — [AWS Database Blog, pgvector 0.8.0 on Aurora](https://aws.amazon.com/blogs/database/supercharging-vector-search-performance-and-relevance-with-pgvector-0-8-0-on-amazon-aurora-postgresql)
- Iterative scans are capped by `hnsw.max_scan_tuples` (default 20,000) and by `work_mem * hnsw.scan_mem_multiplier`. For highly selective filters, a plain B-tree index plus exact search is often faster. Use partial indexes for a few distinct filter values and partitioning for many. — [pgvector README](https://github.com/pgvector/pgvector)
- Combining strict distance thresholds with dense metadata filters can cause runaway scans. Mitigations are a materialized CTE and partitioning by tenant. — [ClickHouse guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres). This source says iterative scans are "off by default". That was true before 1.0 and is now outdated for HNSW per the [CHANGELOG](https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md).
- AWS RDS and Aurora support pgvector 0.8.0. — [AWS What's New (RDS)](https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-rds-for-postgresql-pgvector-080); [Aurora](https://aws.amazon.com/about-aws/whats-new/2025/04/pgvector-0-8-0-aurora-postgresql)

**pgvectorscale (StreamingDiskANN)**
- StreamingDiskANN is a Postgres index type for pgvector data, based on Microsoft's DiskANN. Its default `memory_optimized` storage uses Statistical Binary Quantization. It supports label-based filtered search through a `smallint[]` labels column in the index (`&&` operator, based on Filtered DiskANN). Arbitrary WHERE clauses become slower post-filters. — [pgvectorscale README](https://raw.githubusercontent.com/timescale/pgvectorscale/main/README.md)
- Vendor benchmark (Timescale/Tiger Data): 50M x 768-dim Cohere embeddings on AWS r6id.4xlarge (16 vCPU, 128 GB RAM, NVMe), with PG 16.8, pgvector 0.6.1 and pgvectorscale 0.7.0 vs Qdrant 1.13.4 (binary quantization). At 99% recall, Postgres reached 471.57 QPS vs 41.47 for Qdrant. Latency p50/p95/p99 was 31.07/60.42/74.60 ms for Postgres vs 30.75/36.73/38.71 ms for Qdrant, so Qdrant has better tail latency. Index build took about 11.1 h for pgvectorscale (single-threaded) vs about 3.3 h for Qdrant. The author suggests Qdrant for microservice-style dedicated vector services, native horizontal scaling and fast index builds. — [Tiger Data: pgvector vs Qdrant](https://www.tigerdata.com/blog/pgvector-vs-qdrant)
- The same vendor claims 28x lower p95 latency, 16x higher throughput and 75% lower cost than Pinecone s1 at 99% recall on 50M x 768. — [pgvectorscale README](https://raw.githubusercontent.com/timescale/pgvectorscale/main/README.md)
- pgvectorscale is not listed on RDS's extension allowlist in the sources reviewed. The README covers Docker, source builds and Timescale Cloud only. — [pgvectorscale README](https://raw.githubusercontent.com/timescale/pgvectorscale/main/README.md)

**When a dedicated engine is warranted (vendor view)**
- Signals to benchmark a dedicated vector engine: sub-20 ms p99 under heavy concurrency, billions of vectors, GPU ANN, multi-region active-active writes, and full-corpus re-embedding that causes heavy MVCC bloat (needing VACUUM FULL or pg_repack). The suggested hybrid is CDC from Postgres, as system of record, to a vector engine on the hot path. — [ClickHouse guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)

### Inferences
- Sizing for this product: assume 1 embedding per candidate profile plus about 5-15 chunk or section embeddings (experience entries, skills summary). Then 1M candidates means roughly 5-15M vectors. At 1024 dims as halfvec (2 KB raw per vector), the HNSW index is about 1.3 GB per 1M vectors, scaled from Katz's 3.9 GB per 1M at 1536-halfvec. That is about 13-20 GB for 10-15M vectors, which fits in RAM on an r7g/r8g.2xlarge-4xlarge (64-128 GB). Prefer 768 or 1024-dim embedding models, or Matryoshka truncation, over 1536+ dims to keep the index RAM-resident.
- Recommended pattern: store the full-precision `vector` (or the source text, for re-embedding) and index the `halfvec` cast expression. Add binary quantization plus re-ranking only if RAM pressure appears, and only after measuring recall on real resumes.
- Multi-tenant filtering (organization_id) is the dominant filter. Partition by organization_id (hash or list) for large tenants, or rely on 1.0's default iterative scans for smaller ones. Most queries will also pre-filter on structured fields (location, years of experience). Those often make exact search over a filtered B-tree subset cheaper than ANN.
- pgvectorscale is the stay-in-Postgres scale-out path at about 50M+ vectors or when RAM cost dominates. It requires self-managed Postgres on EC2 (the current docker-compose setup), not RDS.
- A dedicated vector DB (Qdrant/Milvus) is not justified below about 50-100M vectors for a recruiter-facing workload, where 50-100 ms latency is acceptable.

### Gaps
- No independent (non-vendor) benchmark of pgvector 1.0 vs Qdrant, Milvus, Weaviate, OpenSearch or Vespa at 1-10M vectors was retrieved. VectorDBBench and ann-benchmarks leaderboards were not fetched within the tool budget.
- No published HNSW build times at 10M vectors for 768/1024 dims on pgvector 1.0 were found. The 1M figures come from pgvector 0.7.0 on a 64-vCPU machine.
- Whether pgvectorscale supports pgvector 1.0 and PG17 was not confirmed.

## 2. Keyword/Boolean search inside Postgres vs external search engines; hybrid search

### Takeaway
Built-in Postgres full-text search lacks corpus-aware ranking (no BM25/IDF). Two BM25 extensions now fill that gap. pg_textsearch (Tiger Data, PostgreSQL License, v1.0 GA April 2026) is the permissive option. ParadeDB pg_search (AGPL-3.0) has the most features: tokenizers, facets, and vectors in the same index. Hybrid BM25 + vector with Reciprocal Rank Fusion can be done in one SQL query, so OpenSearch/Elasticsearch is not needed initially.

### Cited Findings
- Postgres `ts_rank` scores documents "in isolation" without corpus-wide statistics, so it cannot weight rare terms higher. BM25 adds rarity (IDF), term-frequency saturation and length normalization. — [ParadeDB: Hybrid Search in PostgreSQL, the Missing Manual](https://paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual)
- RRF fuses ranked lists by summing 1/(k + rank) with k typically 60, avoiding score normalization across BM25 and vector scales. Each branch is an `ORDER BY ... LIMIT` with a `RANK()`/`ROW_NUMBER()` window. Branches can be weighted (e.g., text 1.0 and vector 0.7, or 0.7/0.3), and extra signals like recency can be added as ranked lists. — [ParadeDB RRF docs](https://docs.paradedb.com/documentation/hybrid/rrf); [ParadeDB blog](https://paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual)
- ParadeDB pg_search is AGPL-3.0, and its Enterprise edition waives the copyleft. — [ParadeDB docs (enterprise)](https://docs.paradedb.com/deploy/enterprise); [ParadeDB AGPL blog](https://paradedb.com/blog/agpl)
- pg_search is not available on Amazon RDS (allowlisted extensions only). The workaround is a ParadeDB logical-replication subscriber (PG17+), which copies rows but not schema or indexes. ParadeDB's docs conflict on whether the replica deployment requires Enterprise. — [ParadeDB logical replication](https://docs.paradedb.com/deploy/self-hosted/logical-replication); [DEV write-up](https://dev.to/r4jeshwar/building-advanced-search-with-postgresql-pgsearch-on-aws-50e1)
- As of 0.25.0, pg_search requires the pgvector extension. — [ParadeDB docs via search](https://docs.paradedb.com/documentation/hybrid/overview)
- pg_textsearch (Tiger Data) is under the PostgreSQL License, was open-sourced December 2025, reached v1.0 GA on 2026-04-03 and is v1.1.0 on Tiger Cloud. It indexes `text` columns and expressions, supports PG 17 and 18, and uses Block-Max WAND top-K pushdown. pg_search supports PG 15+ and has the broadest features: tokenizers, highlighting, facets and aggregations, columnar filter storage, and vectors in the same index. pg_search was retired from Neon on 2026-09-21. — [Neon comparison FAQ](https://neon.com/faqs/pg-search-vs-pg-textsearch-vs-lakebase-search-bm25); [PostgreSQL.org news, pg_textsearch v1.0](https://www.postgresql.org/about/news/pg_textsearch-v10-3264); [EDB docs](https://www.enterprisedb.com/docs/pg_extensions/pg_textsearch/)
- pg_textsearch was released on GitHub December 2025 after being Tiger Cloud-only. — [It's FOSS](https://itsfoss.com/news/tiger-data-pg-textsearch/)

### Inferences
- Recruiter Boolean search ("java AND (spring OR micronaut) NOT intern") maps naturally onto Postgres `to_tsquery`/`websearch_to_tsquery` on a GIN-indexed tsvector, which handles Boolean logic well. BM25 matters for ranking free-text JD queries. A practical split: tsvector+GIN for strict Boolean filters, a BM25 extension for the ranked keyword branch, and pgvector for the semantic branch, fused with RRF. Then an LLM re-ranks the top 50-100.
- `pg_trgm` (contrib, available on RDS) is the right tool for fuzzy matching of names, company names and skill aliases (typo tolerance), and for dedup blocking.
- License choice: in a self-hosted commercial SaaS, AGPL pg_search may impose obligations if the modified extension is offered over a network. pg_textsearch (PostgreSQL License) avoids this. Both require self-managed Postgres (EC2/Docker), not RDS, in the sources found.
- OpenSearch/Elasticsearch becomes worth it when you need advanced analyzers and synonyms at scale, multi-language stemming, heavy faceting or aggregations across tens of millions of docs, or horizontal sharding of search independent of the OLTP database. It would be fed by CDC from Postgres. Typesense and Meilisearch target smaller, typo-tolerant, instant-search UX and are not obviously better here.

### Gaps
- No benchmark of pg_textsearch or pg_search vs OpenSearch/Elasticsearch on millions of documents was retrieved.
- Boolean/phrase query support details for pg_textsearch were not confirmed. The Neon page doesn't cover them.
- No sources were fetched on Typesense, Meilisearch or Vespa.

## 3. Schema design, multi-tenancy, object storage, versioning

### Takeaway
No authoritative sources were fetched on this question. The recommendation below is design inference consistent with the pgvector filtering and partitioning guidance above: normalized core tables with a JSONB "raw parse" column, organization_id on every row (with optional RLS), original files in S3/MinIO, and immutable resume versions.

### Cited Findings
- pgvector recommends partitioning when filtering on many distinct values and partial indexes for few. Partitioning by tenant prunes the vector search space. — [pgvector README](https://github.com/pgvector/pgvector); [ClickHouse guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)

### Inferences
- Proposed tables, all carrying `organization_id`:
  - `candidate`: canonical person, with merged fields, current location, notice period, salary, consent status and `deleted_at`.
  - `resume_file`: the S3 key, sha256, mime type, size, source (upload/email/portal/integration) and received_at. The original binary lives in MinIO/S3, never in Postgres.
  - `resume_version`: candidate_id, resume_file_id, parsed_json JSONB (the full LLM/parser output, for audit and reprocessing), parser_version, raw_text and is_current.
  - `experience`: company, normalized_company_id, title, normalized_title, start, end, responsibilities text, and industry.
  - `education`, `certification`.
  - `skill` (normalized dictionary, e.g., aligned to ESCO/O*NET) and `candidate_skill` (skill_id, years, last_used, source_version_id).
  - `candidate_embedding`: candidate_id, version_id, kind (profile/experience/skills), model_name, model_version, embedding halfvec(n).
- Use normalized tables where the matching engine needs to filter, aggregate or join: years of experience, skills, titles, location. JSONB holds the full raw parse plus rarely queried fields. A GIN index on JSONB works for ad-hoc filters but gives poorer planner statistics than typed columns.
- Versioning: new uploads create a new `resume_version`. The candidate's denormalized "current" fields and embeddings are recomputed from the latest version, and older versions are kept for audit and retention limits.
- Multi-tenant isolation: put organization_id first in composite indexes, add Postgres Row-Level Security as defence in depth, and use per-tenant S3 prefixes. Hash-partition big tables by organization_id once a few tenants dominate volume.

### Gaps
- No case studies (e.g., ATS vendors' published schemas) were found within the budget. The schema is a proposal, not a sourced finding.

## 4. Duplicate resume detection and profile merging

### Takeaway
Use layered detection. Exact file hash and normalized email/phone run synchronously at ingest. Near-duplicate text detection uses MinHash LSH (datasketch, with a Redis-backed option). Embedding cosine similarity and probabilistic entity resolution (Splink on DuckDB) run as batch jobs. Splink scales to millions on one machine but tends to over-match, so merges should be human-confirmed or high-threshold.

### Cited Findings
- datasketch MinHashLSH supports Jaccard-threshold queries, and LSH Forest supports top-K. A tutorial uses threshold 0.6 with 96 permutations and shows a Redis storage backend for the LSH index. — [Yorko: near-dup detection with datasketch](https://yorko.github.io/2023/practical-near-dup-detection); [datasketch repo summary](https://docsearch.algolia.com/mcp/docs/repo/ekzhu/datasketch)
- Splink with DuckDB can link around 5M records on a 4-core/16 GB laptop and tens of millions on high-spec cloud machines. Spark is recommended for 100M+. The Postgres backend is "relatively new", not fully tested, lacks some fuzzy string functions and receives "minimal levels of support". — [Splink backends docs](https://moj-analytical-services.github.io/splink/topic_guides/splink_fundamentals/backends/backends.html); [Splink README](https://raw.githubusercontent.com/moj-analytical-services/splink/master/README.md)
- Splink runtime is driven by the number of pairwise comparisons, which blocking rules control, rather than by input row count. — [Robin Linacre, fast deduplication](https://robinl.github.io/fast_deduplication/)
- In a 2025 Commonwealth Bank of Australia paper, Dedupe failed to scale beyond 2M records due to memory, and Splink had the lowest precision (60-76.5%) but high recall (85.7-98.4%), suggesting over-matching. — [arXiv 2508.03767](https://arxiv.org/pdf/2508.03767)

### Inferences
- Ingest-time checks are cheap and deterministic, and belong in the ARQ parse job:
  1. sha256 of the file bytes, giving exact re-upload detection.
  2. sha256 of normalized extracted text.
  3. Lowercased email (strip Gmail dots and "+" tags cautiously) and E.164 phone via the `phonenumbers` library, each behind a unique index per organization.
- Near-duplicate detection: MinHash over word 5-shingles with Jaccard ≥ about 0.8 flags the same resume in a different format. Embedding cosine ≥ about 0.95 among the same name or employer flags an updated version. Both raise a "possible duplicate" for review rather than auto-merging. These thresholds need tuning on real data.
- Merging: keep `candidate` as the golden record with `candidate_merge_log` (from_id, to_id, reason, actor). Re-point resume_versions and keep provenance per field. Splink can run as a periodic batch over exports, given its precision issues and weak Postgres backend.

### Gaps
- No published accuracy figures for resume-specific deduplication were found.
- SimHash vs MinHash comparisons for resumes were not researched.

## 5. Incremental indexing, re-embedding, Redis caching, LLM rate limiting

### Takeaway
pgvector's HNSW needs no training and supports incremental inserts, so new resumes can be indexed as they arrive via ARQ jobs. Model changes should use a side-by-side column or table and a backfill plus swap, to avoid MVCC bloat. Specific sources on Redis JD caching and LLM rate limiting were not retrieved.

### Cited Findings
- HNSW can be created before data exists, since it has no training step. IVFFlat must be built after data is loaded and degrades as data drifts, which favors HNSW for continuous ingestion. — [pgvector README](https://github.com/pgvector/pgvector)
- Full-corpus re-embedding creates MVCC bloat. Dead tuples need vacuum, and shrinking tables may need VACUUM FULL or pg_repack. — [ClickHouse guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)
- pgvector 1.0 reduces HNSW vacuum memory and adds vacuum progress reporting. 0.8.3 and 0.8.4 fixed HNSW corruption and repair errors during vacuum. — [pgvector CHANGELOG](https://raw.githubusercontent.com/pgvector/pgvector/master/CHANGELOG.md)
- Building HNSW on a large existing table is memory-bound. Raise `maintenance_work_mem` (the vendor suggests 8-16 GB) and the parallel maintenance workers. — [pgvector README](https://github.com/pgvector/pgvector); [ClickHouse guide](https://clickhouse.com/resources/engineering/scale-vector-search-postgres)

### Inferences
- Pipeline built on the existing Redis+ARQ setup:
  1. `ingest`: store to S3, hash, exact-dedup.
  2. `extract`: text/OCR.
  3. `parse`: LLM structured extraction.
  4. `normalize`: skills and titles.
  5. `embed`: batched.
  6. `index`: insert rows, so the HNSW and BM25 indexes update transactionally.
  7. `dedup_check`.
  Each step is idempotent and keyed on resume_version_id, with retries and a dead-letter state.
- Re-embedding on a model change: add a new `candidate_embedding` table or partition with model_version and build its index with `CREATE INDEX CONCURRENTLY`. Backfill in throttled ARQ batches, switch reads via config, then drop the old table. Dropping a table avoids the bloat that an in-place UPDATE causes.
- Redis caching: cache the JD embedding (key hash(model+JD text)), the hybrid-retrieval candidate ID list per (org, JD hash, filters) with a short TTL, and LLM re-rank or explanation results per (JD hash, candidate_version_id). Invalidate by org-level version counter bumps when new resumes arrive.
- LLM rate limiting: use Redis token-bucket counters per provider key and per org, plus ARQ `max_jobs` concurrency caps. Batch embedding calls.

### Gaps
- No sources were fetched on ARQ-specific throughput or Redis caching patterns for semantic search. These are design inferences.

## 6. Data privacy and compliance for candidate PII (GDPR, India DPDP)

### Takeaway
India's DPDP Rules were notified 14 Nov 2025 with an 18-month phased rollout, so most fiduciary obligations, including retention and erasure (Rule 8), likely apply around May 2027 (unconfirmed). Under GDPR, the French regulator CNIL treats 2 years after last contact as the default ceiling for keeping unsuccessful candidates in a CV database. The architecture needs per-candidate consent records, retention timers, hard-delete across Postgres, S3, embeddings, caches and backups, and encryption at rest.

### Cited Findings
- DPDP Rules 2025 were notified 14 November 2025, with an 18-month phased compliance period. Board and tribunal provisions took effect immediately. — [PIB backgrounder](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655); [YourStory](https://yourstory.com/2025/11/digital-personal-data-protection-dpdp-rules-2025-rollout-over-18-months)
- Consent manager framework (Rule 4) is in Phase II, effective 14 November 2026. Retention and erasure (Rule 8) is in Phase III. The search did not give an exact Phase III date. — [Delhi IT annexure](https://it.delhi.gov.in/sites/default/files/IT/generic_multiple_files/annexure-i.pdf)
- DPDP Rules set defined retention timelines for e-commerce, online gaming and social media intermediaries, which are not recruitment-specific. — [SCC Online](https://www.scconline.com/blog/post/2025/12/26/digital-personal-data-protection-rules-2025-key-highlights/)
- Breach notification to the Data Protection Board is required within 72 hours, according to commentary. — [Legal500](https://www.legal500.com/intelligence/india/privacy/a-closer-look-at-the-dpdp-rules-2025)
- CNIL (France): unsuccessful candidates' data may stay in an active CV database for up to 2 years from last contact unless the candidate agrees to longer. Candidates should be informed and able to object. — [Baker McKenzie](https://connectontech.bakermckenzie.com/?p=119); [Claeys & Engels](https://www.claeysengels.be/en-gb/node/3659); [CNIL recruitment guide (PDF)](https://www.cnil.fr/sites/cnil/files/atoms/files/guide_-_recrutement.pdf)
- GDPR sets no EU-wide CV retention period. In the Netherlands, practice is about 4 weeks for unsuccessful applicants. — [Recruitee blog](https://recruitee.com/blog/gdpr-in-recruitment)
- CNIL has named recruitment one of its 2026 enforcement priorities (vendor-reported). — [donneespersonnelles.fr](https://donneespersonnelles.fr/rgpd-recrutement)

### Inferences
- Schema support:
  - `consent` table: candidate_id, purpose (store/match/contact by voice agent), source, timestamp, notice version, withdrawn_at.
  - `retention_until` on candidate, configurable per org and jurisdiction.
  - A nightly ARQ purge job.
- Right to erasure has to cover every copy:
  - Postgres rows, including embeddings and BM25 indexes. Rows deleted from indexed tables are removed from indexes on vacuum.
  - S3 objects, including versioned objects.
  - Redis cache keys.
  - Voice-agent call recordings and transcripts tied to the candidate.
  - Logs.
  Backups age out on a documented schedule rather than being edited.
- Encryption: RDS/EBS/S3 SSE-KMS at rest and TLS in transit. Optionally add application-level encryption (e.g., pgcrypto or envelope encryption) for salary and phone fields. Keep a hashed email/phone for dedup so lookups still work.
- The AI Voice Agent integration (Phase 5) adds call recordings as candidate PII, plus a consent-to-contact requirement. Store consent before outbound calls.

### Gaps
- The exact DPDP Phase III effective date and any recruitment-specific DPDP retention rule were not confirmed. Check the Gazette.
- AWS-specific compliance guidance (e.g., AWS KMS and Macie for PII) was not researched within the budget.
- Neither the EU AI Act's classification of recruitment AI as high-risk nor its obligations (logging, human oversight) were researched. This is worth a separate check, since automated candidate ranking falls into that category.
