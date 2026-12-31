# Commercial Resume/CV Parsing and Matching APIs: Pricing and Vendor Comparison (as of late Dec 2026)

Research date: 2026-12-29. All prices in USD unless noted. "Verified" means read directly on the vendor's own page on 2026-12-29. "Secondary" means taken from a third-party roundup, often a competitor's blog, and not confirmed on the vendor's page. Cost estimates assume an average resume of 2 pages wherever billing is per page.

## Vendors, pricing models, features and compliance

### Takeaway
Of the dedicated resume parsers, only Affinda publishes a full, verifiable volume price list: $0.10 per document self-serve, falling to about $0.0175 per document at 1.2M per year. A self-hosted option is also listed. Textkernel (Sovren/Tx), RChilli, DaXtra, HireAbility and Lightcast are all quote-only on their own sites. The cloud document AI services (AWS, Google, Azure) are much cheaper per page, but they return OCR text and layout, not resume fields, so an LLM or NLP extraction layer would have to be built on top.

### Cited Findings

**Affinda (Australia). Resume Parser and recruitment AI (Verified, 2026-12-29)**
- Hosted self-serve costs US$0.10 per document, paid by card with no annual commitment. The first 14 days include 1,000 free documents. — [Affinda Resume Parser pricing](https://www.affinda.com/resume-parser/pricing/)
- Hosted annual plans (documents per year / price): 66k / $3,600; 132k / $6,000; 240k / $9,000; 600k / $15,000; 1.2M / $21,000; 2.5M / $31,000; 5M / $48,000. Above 5M is contact sales. Overage is billed at the committed per-document rate. — [Affinda Resume Parser pricing](https://www.affinda.com/resume-parser/pricing/)
- Self-hosted annual plans (run in your own environment, free evaluation): 500k / $12,000; 1.2M / $18,000; 2.5M / $25,000; 5M / $34,000. The page positions self-hosting for "specific data residency or deployment requirements". — [Affinda Resume Parser pricing](https://www.affinda.com/resume-parser/pricing/)
- Compliance: GDPR compliant, SOC 2 (shown as a logo), ISO 27001:2022. A Trust Centre is at trust.affinda.com. — [Affinda Resume Parser pricing](https://www.affinda.com/resume-parser/pricing/); [Affinda Extract pricing](https://www.affinda.com/pricing)
- On Affinda's general Extract product, regional hosting and data residency controls are paid add-ons, and on-premise or private cloud is a paid add-on. — [Affinda pricing](https://www.affinda.com/pricing)
- Features (per Eden AI's roundup): job description parsing, candidate search and matching, CV redaction and summaries. — [Eden AI, "Best resume parser APIs", updated 2026-12-04](https://www.edenai.co/post/best-resume-parser-apis)
- Conflict: the Eden AI roundup describes Affinda pay-as-you-go as "$0.20/page" (about $400 per 1,000 two-page CVs). Affinda's own page says $0.10 per document. Prefer Affinda's page. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis) vs [Affinda](https://www.affinda.com/resume-parser/pricing/)

**Textkernel (Netherlands; includes the former Sovren and the Tx Platform; owned by Bullhorn)**
- Pricing is not public. The parser "pricing" page shows no prices, only "Request a demo" or contact. — [Textkernel parser pricing page](https://textkernel.com/products-solutions/parser/pricing) (checked 2026-12-29)
- A secondary listing reports 500 free credits for testing the parser through the API. — [Search summary citing Textkernel pricing page](https://textkernel.com/products-solutions/parser/pricing). Unverified: this claim was not visible on the fetched page.
- Third-party aggregators show "$99/month Professional" (Toolradar) and Sovren editions at "$99 to $200" (TrustRadius). Both are unverified and of unclear billing unit. — [Toolradar](https://toolradar.com/tools/textkernel/pricing); [TrustRadius Sovren pricing](https://www.trustradius.com/products/sovren-resume-parser/pricing)
- Eden AI describes it as an enterprise parser with deep field extraction, a skills taxonomy and labour market data, multilingual, quote only. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- The parser page calls it "the industry's most used parsing engine for accuracy and speed". This is a marketing claim with no published benchmark. — [Textkernel](https://textkernel.com/products-solutions/parser/pricing)

**RChilli (India/US). Resume, JD parsing, Search & Match, enrichment**
- Its own pricing page publishes no prices. It is a custom quote by volume. Products: resume extraction, JD extraction, search and match, data enrichment. ERP integrations are priced by platform (Oracle HCM, SAP SuccessFactors, PeopleSoft, Salesforce, ServiceNow; listed on the Oracle Cloud Marketplace and SAP Store). Cloud and on-premise options exist ("host the API on your own server"). — [RChilli pricing](https://www.rchilli.com/pricing) (checked 2026-12-29)
- Secondary: credit-based, $75 per 500 credits (about $150 per 1,000). Capterra lists the starting price as "$75.00 per month". — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis); [Capterra RChilli](https://www.capterra.com/p/105548/Rchilli-Resume-Parser-Web-API/) (page blocked; figure from the search snippet)

**HireAbility (ALEX Resume Parser, US)**
- Quote-only, per-parse pricing; a free trial is available. Output is XML or JSON, and private cloud deployment is offered. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis); [SourceForge ALEX](https://www.sourceforge.net/software/product/ALEX-Resume-Parser)
- Language counts conflict between sources: "over 40 languages and dialects" (Slashdot/SourceForge), "over 50" (TrustRadius, which lists 24 named languages), "more than 50" (Eden AI). — [Slashdot](https://slashdot.org/software/p/ALEX-Resume-Parser/); [TrustRadius](https://www.trustradius.com/products/hireability/details); [Eden AI](https://www.edenai.co/post/best-resume-parser-apis)
- Also available as a provider through Eden AI. — [Eden AI HireAbility page](https://www.edenai.co/providers/hireability)

**DaXtra (UK)**
- Quote-only. Staffing-focused, with ATS integrations, multilingual support and private cloud deployment. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis); [Parseur vs DaXtra (competitor page)](https://parseur.com/compare-to/daxtra-alternative)
- Capterra's "starting at 0.01 per month" looks like a data error, so ignore it. — [Capterra DaXtra](https://www.capterra.com/p/133344/Daxtra/)

**Eden AI (France). Aggregator: one API key, many parsing providers**
- Resume Parser providers include Affinda, Klippa, Extracta, Senseloaf, HireAbility and OpenAI. — [Eden AI Affinda](https://www.edenai.co/expert-models/affinda-resume-parser); [Eden AI Klippa](https://www.edenai.co/expert-models/klippa-resume-parser); [Eden AI Extracta](https://www.edenai.co/expert-models/extracta-resume-parser); [Eden AI Senseloaf](https://www.edenai.co/expert-models/senseloaf-resume-parser)
- Per-unit prices on Eden AI (roundup updated 2026-12-04): Affinda $0.070/file; Senseloaf $0.045/file; Klippa $0.10/page; Extracta $0.10/page; OpenAI GPT-4o $0.04/page. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis); the same figures appear in the [old Eden AI docs](https://old-docs.edenai.co/reference/ocr_resume_parser_create)
- Secondary: a 5.5% platform fee on credit purchases (prepaid credits, pay-per-use). — reported in a search summary of a third-party review ([techbloat](https://www.techbloat.com/software/eden-ai/)). Unverified.

**Superparser**
- Secondary: 50 free credits a month; $40 for 500 a month (about $0.08 each); $200 for 5,000 a month (about $0.04 each). Language support is poorly documented. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- G2 says it extracts 150+ fields. One 2021 G2 review says it supports English only. — [G2 SuperParser](https://www.g2.com/products/superparser/reviews)
- The vendor site (superparser.com) failed with an SSL error on 2026-12-29, so prices are unverified. This may signal the service is unmaintained. — direct fetch attempt

**Lightcast (skills taxonomy and extraction, not a full parser)**
- The free "public-good" tier allows up to 50 skill-extraction requests a month and is not for production. Model versions are tuned for job postings, resumes and learning materials. — [Lightcast API access docs](https://docs.lightcast.io/lightcast-api/docs/api-access); [Lightcast free API access](https://docs.lightcast.io/lightcast-api/docs/free-api-access)
- Paid access is quote-only and billed annually, scoped by product, seats, geographies and redistribution rights. This is secondary, from a competitor blog. — [jobspipe on Lightcast pricing](https://jobspipe.dev/blog/lightcast-pricing.md); [Lightcast pricing](https://lightcast.io/pricing)

**Skima AI**
- Secondary (Skima's own blog): starts at $99, with a custom-priced Enterprise plan. — [Skima blog](https://skima.ai/blog/industry-trends-and-insights/best-resume-parser-api); [Skima affordable parser post](https://skima.ai/blog/product-deep-dives/affordable-resume-parser)

**Extracta (general schema-defined document extraction, not CV-specific)**
- Secondary: $90 a month subscription, or $129 pay-as-you-go. $0.10 per page via Eden AI. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)

**Other notable options**
- Klippa: quote-based (Eden AI $0.10/page). Handles scans, mobile photos and low-quality documents; GDPR, ISO and regional hosting. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- Hirize: about $145 per 1,000 credits, with parsing plus candidate matching. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- SenseLoaf: quote-only directly, $0.045/file via Eden AI. Parsing, matching, screening and PII masking. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- CVParser AI: from £50 per 1,000 CVs (about $65), with language detection. — [Eden AI roundup](https://www.edenai.co/post/best-resume-parser-apis)
- APILayer Resume Parser: NLP service that turns PDF/Word to JSON. No price found. — [search results, Dec 2026](https://www.edenai.co/post/top-10-ocr-resume-parser-api)

**Generic cloud document AI (OCR/layout only: they extract no resume fields)**
- AWS Textract (US West Oregon list prices on the page; US East available via the calculator):
  - Detect Document Text: $1.50 per 1,000 pages for the first 1M, then $0.60.
  - Tables: $15, then $10. Forms: $50, then $40. Queries: $15.
  - Free tier for 3 months: 1,000 pages a month on Detect Text, 100 pages a month on Analyze.
  - Source: [AWS Textract pricing](https://aws.amazon.com/textract/pricing/) (checked 2026-12-29)
- Google Document AI:
  - Enterprise Document OCR: first 1,000 pages free, $1.50 per 1,000 pages up to 5M, then $0.60.
  - Layout Parser: $10 per 1,000 pages. Form Parser and Custom Extractor: $30 per 1,000 for the first 1M, then $20.
  - Custom processor hosting: $0.05 an hour (about $438 a year).
  - Word documents count as one page per 3,000 characters. Failed requests are not billed.
  - Source: [Google Document AI pricing](https://cloud.google.com/document-ai/pricing) (checked 2026-12-29)
- Azure Document Intelligence:
  - Billed per 1,000 pages: Read in 0–1M and 1M+ bands, plus Layout, Prebuilt and Custom extraction. The F0 free tier covers 500 pages a month (per search snippet).
  - Commitment tiers: Read at 500k, 2M, 8M or 16M pages a month; extraction at 20k, 100k, 500k or 1M pages a month.
  - Connected containers run on-prem, and disconnected containers carry an annual licence (up to 96M or 192M Read pages).
  - Dollar figures did not render on the page, so they are unverified here.
  - Source: [Azure Document Intelligence pricing](https://azure.microsoft.com/en-us/pricing/details/document-intelligence/)

### Inferences
- Affinda is the only dedicated resume parser with transparent volume pricing and a self-hosted SKU. That makes it the natural "buy" benchmark, and the easiest to integrate on a trial basis.
- The quote-only enterprise vendors (Textkernel, RChilli, DaXtra, HireAbility) usually mean annual contracts and sales cycles, which adds lock-in. Textkernel's ownership by Bullhorn, an ATS vendor, may matter if the platform competes with Bullhorn.
- The cloud OCR services cost $1.50 per 1,000 pages or less. Pairing OCR (or native text extraction for DOCX/PDF) with an LLM for structuring is likely the cheapest path at 1M+ scale. LLM token cost must be added; this researcher did not cover it.
- Of these vendors, only Textkernel, RChilli, Affinda, Hirize and SenseLoaf advertise matching or search. The others are parsing-only, so the matching engine would have to be built either way.

### Gaps
- Official Textkernel, RChilli, DaXtra, HireAbility, Lightcast, Skima and APILayer prices could not be verified because they are quote-only or the pages did not load.
- Superparser's site was unreachable, so its current pricing and operating status are unknown.
- Azure dollar rates did not render.
- No independent, recent accuracy benchmarks across vendors were found. Accuracy claims are all vendor marketing.
- Language counts for Affinda, RChilli and Textkernel were not confirmed on primary pages. HireAbility's figures conflict (40+ vs 50+).
- Per-vendor data residency regions (EU and India specifically) were not confirmed, except Affinda's paid add-on, RChilli's on-prem option and Azure/AWS/GCP regional availability.

## Estimated cost to parse 10k, 100k and 1M resumes

### Takeaway
At 1M resumes a year, Affinda costs about $21k hosted or $18k self-hosted (verified). Eden AI providers cost $45k–$70k, and RChilli at list credit rates about $150k (secondary; volume discounts are likely). Raw cloud OCR costs about $2–3k for 2M pages, but that buys text extraction only.

### Cited Findings
Estimates below are arithmetic on the prices cited above. The 2-pages-per-resume assumption applies only to per-page billing.

| Vendor | Pricing basis (source status) | 10k resumes | 100k resumes | 1M resumes |
|---|---|---|---|---|
| Affinda hosted | $0.10/doc self-serve; annual tiers (Verified, [Affinda](https://www.affinda.com/resume-parser/pricing/)) | ~$1,000 self-serve (or the 66k plan at $3,600) | $6,000 (132k plan) | $21,000 (1.2M plan) |
| Affinda self-hosted | annual tiers (Verified) | n/a (min 500k plan, $12,000) | $12,000 (500k plan) | $18,000 (1.2M plan) |
| Eden AI → Affinda | $0.07/file plus a possible 5.5% fee (Secondary, [Eden AI](https://www.edenai.co/post/best-resume-parser-apis)) | ~$700 | ~$7,000 | ~$70,000 |
| Eden AI → SenseLoaf | $0.045/file (Secondary) | ~$450 | ~$4,500 | ~$45,000 |
| Eden AI → Klippa / Extracta | $0.10/page × 2 pages (Secondary) | ~$2,000 | ~$20,000 | ~$200,000 |
| Eden AI → OpenAI | $0.04/page × 2 (Secondary) | ~$800 | ~$8,000 | ~$80,000 |
| RChilli | $75 per 500 credits list (Secondary) | ~$1,500 | ~$15,000 | ~$150,000 at list; quote likely lower |
| Superparser | $200 per 5,000 a month (Secondary, unverified, site down) | ~$400 | ~$4,000 | unknown (enterprise) |
| CVParser AI | £50 per 1,000 (Secondary) | ~$650 | ~$6,500 | ~$65,000 |
| Hirize | ~$145 per 1,000 credits (Secondary) | ~$1,450 | ~$14,500 | ~$145,000 |
| Textkernel / DaXtra / HireAbility / Lightcast / Skima / APILayer | Quote-only | quote | quote | quote |
| AWS Textract Detect Text (OCR only) | $1.50 per 1k pages, then $0.60 above 1M (Verified, [AWS](https://aws.amazon.com/textract/pricing/)) | ~$30 | ~$300 | ~$2,100 (2M pages) |
| Google Doc AI Enterprise OCR (OCR only) | $1.50 per 1k pages, first 1k free (Verified, [Google](https://cloud.google.com/document-ai/pricing)) | ~$29 | ~$299 | ~$2,999 |
| Google Doc AI Layout Parser | $10 per 1k pages (Verified) | ~$200 | ~$2,000 | ~$20,000 |

### Inferences
- Most resumes arrive as born-digital PDF or DOCX, so OCR is needed only for scanned files. The true OCR cost for a build approach is likely a fraction of the figures above.
- A build approach (local text extraction, OCR fallback, then LLM structuring) would beat Affinda's $0.0175/doc at 1M only if LLM cost per resume stays below about $0.015. This needs checking against current LLM pricing, which was outside this scope.
- Affinda's self-hosted tier ($18k for 1.2M) gives a firm "buy" price ceiling for a data-residency-compliant (e.g. India/EU in your own cloud) deployment.

### Gaps
- No public per-resume prices exist for the enterprise vendors, so their costs need RFQs.
- LLM structuring cost and matching/search add-on pricing (e.g. Textkernel Search & Match, RChilli Search & Match) were not found.

## Acquisitions, shutdowns and rebrands

### Takeaway
The main consolidation: Textkernel acquired Sovren in 2021, and Bullhorn acquired Textkernel in 2024. Sovren now operates under "Textkernel by Bullhorn". No 2025–2026 acquisitions of the listed vendors were found.

### Cited Findings
- Textkernel (then backed by Main Capital Partners) announced the acquisition of Sovren (Texas) on 30 Nov 2021. — [Textkernel blog](https://www.textkernel.com/learn-support/blog/textkernel-acquires-sovren-to-become-the-global-leader-in-ai-powered-recruitment-technology/)
- Bullhorn acquired Textkernel; the deal closed on announcement and terms were undisclosed. Bullhorn calls Textkernel's parsing central to its AI strategy. — [Staffing Industry Analysts](https://www.staffingindustry.com/news/global-daily-news/bullhorn-acquires-textkernel-provider-ai-recruiting-tools); [Bullhorn blog](https://www.bullhorn.com/uk/blog/bullhorn-acquires-textkernel-to-accelerate-its-ai-strategy/)
- Sovren now appears as "Sovren Group (a Textkernel by Bullhorn company)". — [LinkedIn](https://linkedin.com/company/sovrentextkernel)
- Superparser's website returned an SSL failure on 2026-12-29. Its status is uncertain, and this is not a confirmed shutdown. — direct fetch attempt

### Inferences
- If the platform might compete with Bullhorn's ATS, depending on Textkernel puts a core capability in a competitor's hands.

### Gaps
- No search confirmed recent rebrands or shutdowns of RChilli, DaXtra, HireAbility, Affinda or Skima. The search was limited, so treat this as "none found", not "none happened".
