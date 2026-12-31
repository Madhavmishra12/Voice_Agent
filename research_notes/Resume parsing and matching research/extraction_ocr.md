# Resume File Text/Layout Extraction and OCR (as of late Dec 2026)

## Q1: How do the document extraction libraries compare (license, speed, multi-column/table quality, footprint, maintenance)?

### Takeaway
For self-hosted, commercially safe use, **Docling (MIT)** gives the best balance of layout and reading-order quality on CPU, at about 0.76 s/page. **PyMuPDF4LLM** is about 8x faster and has good reading order, but it is **AGPL** (or a paid Artifex licence). MarkItDown and plain Unstructured are weak on PDF structure. MinerU and Marker now have more permissive *code* licences, but Marker's **model weights** still carry commercial restrictions. Legacy .doc and RTF need a LibreOffice-headless conversion step first.

### Cited Findings
**Independent benchmark (OpenDataLoader bench: reading order, table and heading scores normalized 0-1, plus s/page):**
- opendataloader [hybrid]: overall 0.907, reading order 0.934, table 0.928, 0.463 s/page, Apache-2.0 — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- docling: overall 0.882, reading order 0.898, table 0.887, heading 0.824 (best), 0.762 s/page, MIT — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- marker: 0.861 overall, 53.9 s/page (listed as GPL-3.0) — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- unstructured [hi_res]: 0.841 overall, table 0.588, 3.0 s/page; unstructured (fast): 0.686, table 0.000, 0.077 s/page, Apache-2.0 — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- mineru: 0.831 overall, table 0.873, 5.96 s/page (listed as AGPL-3.0) — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- pymupdf4llm: 0.732 overall, reading order 0.885, table 0.401, heading 0.412, 0.091 s/page, AGPL-3.0 — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- markitdown: 0.589 overall, table 0.273, heading 0.000, 0.114 s/page, MIT — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- opendataloader (non-hybrid): 0.831 overall, 0.015 s/page; edgeparse 0.837, 0.036 s/page (both Apache-2.0); nutrient (commercial) 0.885, 0.008 s/page — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- The bench removed the AGPL/GPL engines' parser code (marker, MinerU, PyMuPDF) for licence reasons. Hardware details are only in each engine's evaluation.json — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)

**Docling (IBM / LF AI)**
- Code is MIT. Model licences are separate. Inputs: PDF, DOCX, PPTX, XLSX, HTML, EPUB, EML/MSG, images (PNG/TIFF/JPEG), LaTeX, text. Legacy .doc and RTF are **not listed**. Features include layout, reading order, table structure and OCR for scanned PDFs, plus an optional VLM pipeline (`--vlm-model granite_docling`). Requires Python >= 3.10 (dropped 3.9 in v2.70.0) — [Docling README](https://raw.githubusercontent.com/docling-project/docling/main/README.md)
- A laptop test reports Docling took about 52 s on a scanned document, with legible output — [dev.to comparison](https://dev.to/dmaxdev/markitdown-vs-docling-vs-marker-pdf-to-markdown-for-llms-571o)

**PyMuPDF / PyMuPDF4LLM (Artifex)**
- Dual-licensed: AGPL or a commercial licence from Artifex — [PyMuPDF about](https://pymupdf.readthedocs.io/en/latest/_sources/about.rst); [pymupdf4llm GitHub](https://github.com/pymupdf/pymupdf4llm)
- Layout mode is the default and uses a layout pipeline for reading order. It checks each page and sends pages with no selectable text, or too many illegible characters, to OCR. It uses image heuristics to tell scanned text from photos and offers `force_ocr=True`. The docs are somewhat ambiguous about which mode returns empty strings for textless pages — [PyMuPDF4LLM docs](https://pymupdf.readthedocs.io/en/latest/pymupdf4llm)

**Marker (Datalab)**
- The current README says the **code is Apache 2.0**, but the **weights are under a modified AI Pubs Open RAIL-M licence**. They are free for research, personal use and startups under $5M funding/revenue; other commercial use needs a paid licence. The OpenDataLoader bench still lists Marker as GPL-3.0, which reflects an older licence — [Marker README](https://raw.githubusercontent.com/datalab-to/marker/master/README.md); contrast [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- Inputs: PDF, images, PPTX, DOCX, XLSX, HTML, EPUB. Self-reported speed (pages/s): no_ocr 57.0 (CPU), fast 23.6 (CPU/MPS), balanced 16.9 (GPU+CPU), vllm 4.5 (GPU). Self-reported olmOCR-bench: vllm 83.7, balanced 76.0, fast 66.6, vs docling 50.3. There is an optional `--use_llm` mode with Gemini, Claude, OpenAI-compatible or Ollama backends — [Marker README](https://raw.githubusercontent.com/datalab-to/marker/master/README.md)
- These numbers are Datalab's own, run on its own hardware, and conflict sharply with the independent 53.9 s/page above (probably a different version, mode or hardware) — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench); [MarkTechPost summary via search](https://www.marktechpost.com/2026/07/24/datalab-marker-v2-vs-mineru-docling-and-liteparse-benchmark-breakdown/)

**MinerU (OpenDataLab)**
- Now under the "MinerU Open Source License, based on Apache 2.0 with additional conditions." The latest described release is MinerU 4.5. It supports CPU inference via ONNX Runtime/llama.cpp and GPU on NVIDIA/AMD/Intel/Apple. Inputs: PDF, images, Office docs. The "Basic" tier scores 93.07 on OmniDocBench 1.6 — [MinerU README](https://raw.githubusercontent.com/opendatalab/MinerU/master/README.md)
- Secondary sources say it switched from AGPL-3.0. The extra conditions reportedly apply above 100M MAU or $20M monthly revenue. Sources disagree on the date (v3.1.0, Apr 2026, vs about June 2026) — [Qiita](https://qiita.com/kai_kou/items/5895061d4aed6d7b2864); [ai-heartland](https://ai-heartland.com/rag/mineru/)

**MarkItDown (Microsoft)**
- MIT. Supports PDF, PPTX, DOCX, XLSX (an extra is needed for .xls), images, audio, HTML, CSV/JSON/XML. Microsoft points to Azure Document Intelligence for better PDFs. Official legacy .doc support is unclear — [MarkItDown GitHub](https://github.com/microsoft/markitdown)
- An independent 2026 survey ranks its PDF handling second-to-last of 12 tools: no heading recognition and broken tables. Office docs were reliable — [yage.ai survey](https://yage.ai/share/markitdown-survey-en-20260412.md)

**Legacy .doc / RTF**
- LibreOffice headless (`soffice --headless --convert-to docx --outdir ...`) is the standard batch route and needs no X display. Haystack ships a LibreOfficeFileConverter that does .doc -> .docx -> text. unoserver replaces unoconv for a persistent conversion server — [gist](https://gist.github.com/schluppeck/7136943f93262c024dc01f3e87d6bf95); [Haystack docs](https://docs.haystack.deepset.ai/docs/libreofficefileconverter); [unoconv fork note](https://github.com/pft/unoconv)

### Inferences
- Recommended default for born-digital PDF and DOCX: **Docling (MIT)**, with a fast pre-pass from a permissive text extractor to classify pages. If AGPL is acceptable (internal-only use, or the code is open-sourced, or an Artifex licence is bought), PyMuPDF4LLM is the cheapest high-throughput option and its reading order is nearly as good as Docling's (0.885 vs 0.898). It is much weaker on tables and headings, but resumes rarely depend on complex tables.
- For DOCX specifically, python-docx or Docling's DOCX backend reads the XML directly. No layout model is needed, so it is fast and exact. Text boxes and tables inside DOCX templates still need care.
- Pipeline for .doc, .rtf, .odt and .pages: convert with a LibreOffice/unoserver sidecar container, then send the output down the DOCX path (or convert to PDF and send it down the PDF path).
- Avoid MarkItDown as the main PDF path for resumes, because multi-column and heading structure matter. It is fine as a fallback for Office formats.
- Marker or Surya weights in a commercial SaaS likely need a Datalab licence once the company passes $5M revenue/funding. Treat them as "commercial-licence-required" for planning.

### Gaps
- Apache Tika, pdfplumber, pypdf and antiword/textract were not covered by any benchmark I found. From general knowledge: Tika is Apache-2.0 and Java-based, and pdfplumber/pypdf are MIT/BSD but have no layout model. I found no citable 2026 maintenance status for antiword or textract; both are widely considered stale.
- The bench published no hardware specs, so s/page figures are only comparable within that bench.
- I found no resume-specific benchmark comparing these libraries on multi-column resumes.

## Q2: Which OCR options suit scanned/image resumes (accuracy, CPU vs GPU speed, languages incl. Indic/Arabic, license)?

### Takeaway
Classic OCR is cheap on CPU: **PaddleOCR PP-OCRv5/v6 (Apache-2.0)** is the best all-round choice and covers Devanagari, Tamil, Telugu and Arabic. Tesseract is the fastest and lightest fallback. On GPU, small open VLMs lead the 2026 benchmarks and produce reading-order markdown directly: **PaddleOCR-VL-1.8 (0.9B)**, MinerU 2.5-Pro/4.x, olmOCR-2 and Chandra. Hosted vision LLMs such as Gemini Flash cost about $0.2-2 per 1k pages.

### Cited Findings
- **PaddleOCR**: Apache-2.0. PP-OCRv6 is a unified 50-language model (Chinese, English, Japanese plus 46 Latin-script languages). **PP-OCRv5 multilingual covers 109 languages, including Cyrillic, Arabic, Devanagari, Telugu and Tamil.** PaddleOCR 3.7.0 was released 2026-06-11. It claims a 5.2x CPU speedup for PP-OCRv6 via OpenVINO. PaddleOCR-VL has 109 languages (VL-1.5: 111), and VL-1.8 was released 2026-12-03 — [PaddleOCR README](https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/README.md)
- **PaddleOCR-VL-1.8** (0.9B recognizer plus PP-DocLayoutV4): self-reported 97.44 on OmniDocBench v1.6, and 4.34 pages/s on one A100, which it calls the fastest of the systems it timed — [arXiv 2612.04209](https://arxiv.org/abs/2612.04209)
- OmniDocBench v1.6 (from search summaries, partly self-reported): PaddleOCR-VL-1.6 96.33, MinerU2.5-Pro 95.75. A third-party page lists OXR-1.0 at 97.03 and TeleOCR at 96.91. Rankings conflict between sources — [PaddleOCR-VL-1.6 paper](https://arxiv.org/pdf/2606.03264); [usefulai OmniDocBench](https://usefulai.com/benchmarks/omnidocbench.md); [OmniDocBench repo](https://raw.githubusercontent.com/opendatalab/OmniDocBench/main/README.md)
- **olmOCR-Bench** (from the olmOCR README): olmOCR v0.4.0 82.4, Chandra OCR 0.1.0 83.1, Infinity-Parser 7B 82.5, PaddleOCR-VL 80.0, Marker 1.10.1 76.1, DeepSeek-OCR 75.7, MinerU 2.5.4 75.2, Mistral OCR API 72.0, Nanonets-OCR2-3B 69.5 — [olmOCR README](https://raw.githubusercontent.com/allenai/olmocr/main/README.md)
- **olmOCR-2-7B**: code is Apache-2.0 (the README gives no weights licence). It needs an NVIDIA GPU with >= 12 GB VRAM (tested on RTX 4090, L40S, A100, H100) and 30 GB disk. Claimed cost is under $200 per 1M pages — [olmOCR README](https://raw.githubusercontent.com/allenai/olmocr/main/README.md). The paper states $176 per 1M pages at L40S hourly rates, vs over $6,200 for GPT-4o — [arXiv 2502.18443v2](https://arxiv.org/html/2502.18443v2)
- **Surya (Datalab)**: code is Apache-2.0, weights are under modified Open RAIL-M (free under $5M revenue/funding, otherwise paid). Supports 90+ languages. Older versions were GPL-3.0 and included a "not competitive with Datalab API" clause — [surya-ocr-2 model card](https://huggingface.co/datalab-to/surya-ocr-2); [Surya README](https://raw.githubusercontent.com/datalab-to/surya/HEAD/README.md)
- **Tesseract vs PaddleOCR vs EasyOCR** (small March 2026 test, one invoice, Apple M CPU): Tesseract about 0.16 s at 87.5% of items found; PaddleOCR about 4.9 s at 100%; EasyOCR about 0.66 s at 62.5%. EasyOCR is reported to be 2-3x slower than Tesseract on CPU in other sources — [Codesota](https://codesota.com/ocr/best-for-python); [slavadubrov OCR guide](https://slavadubrov.github.io/blog/2026/03/04/ocr-guide/)
- docTR uses about 320 MB idle memory vs about 800 MB for EasyOCR (memory test only, no accuracy reported) — [dev.to memory/latency test](https://dev.to/tildalice/paddleocr-vs-easyocr-vs-doctr-memory-latency-test-id0)
- A 2026 study evaluates Tesseract and EasyOCR on Bangla, which shows Indic OCR remains an active weak spot — [arXiv 2612.02779](https://arxiv.org/pdf/2612.02779)
- Vision LLM API cost estimates: Gemini 3.5 Flash about $1.93 per 1k pages (858 input / 500 output tokens per page), Gemini 3.1 Flash-Lite about $0.21 per 1k pages. These are third-party estimates. Cloud plain OCR is about $1.50 per 1k pages; Textract forms+tables is $70 per 1k pages — [rogue-marketing](https://the-rogue-marketing.github.io/cheaper-invoice-parser-gemini-ocr-vs-textract/); [beri.net](https://www.beri.net/article/document-extraction-textract-vs-azure-document-intelligence-vs-llm-2026); [aicostcheck](https://aicostcheck.com/blog/ai-ocr-document-processing-costs-2026)
- One 2026 evaluation of 39 engines reports Gemini Flash beating Textract on forms and handwriting, and Tesseract/Docling failing on handwriting — [Towards Data Science](https://towardsdatascience.com/i-spent-2026-evaluating-39-ocr-engines-on-6-tasks)

### Inferences
- Recommended tiers:
  1. **CPU default for scanned pages**: PaddleOCR PP-OCRv5/v6 (via Docling's OCR plugin, or RapidOCR's ONNX packaging), with Tesseract as the light fallback.
  2. **GPU tier for hard scans and photos**: PaddleOCR-VL-1.8 (small, fast, Apache-licensed project; confirm the weights licence) or MinerU 4.x.
  3. **Optional API escalation** for low-confidence pages: Gemini Flash-Lite class models. This sends candidate PII to a third party, so it needs consent and a DPA.
- Indian languages: most resumes are English, but PaddleOCR v5 multilingual covers Devanagari/Tamil/Telugu, and Surya covers 90+ languages under restrictive weights. Arabic is covered by PaddleOCR v5 and Tesseract.

### Gaps
- No single neutral benchmark covers all of Tesseract, PaddleOCR, docTR, EasyOCR, RapidOCR, Surya and VLMs on the same documents. The figures above come from different setups.
- The weights licences for PaddleOCR-VL-1.8 and olmOCR-2 were not confirmed from the model cards.
- I found no resume-specific OCR accuracy data, and no Indic-script OCR comparison beyond Bangla.
- Qwen-VL, Claude and GPT vision were not independently benchmarked in the sources I read.

## Q3: How to detect when a PDF needs OCR, and how to handle multi-column layouts, headers/footers, tables and embedded images?

### Takeaway
Detect OCR need per page: no or near-zero extractable characters, a high ratio of illegible/replacement characters, or a large image covering the page. Fix reading order with a layout model (Docling, PyMuPDF4LLM layout, or a YOLO layout detector), not raw text-stream order. Multi-column resumes are the main failure mode.

### Cited Findings
- PyMuPDF4LLM per-page logic: OCR when there is no selectable text or too many illegible characters; image heuristics separate scanned text from photos; `force_ocr` handles corrupt text layers — [PyMuPDF4LLM docs](https://pymupdf.readthedocs.io/en/latest/pymupdf4llm)
- PDFs have no concept of columns, only positioned text runs, so extractors that sort by position interleave the sidebar and main column line by line. In one test, 2 of 3 extractors lost both jobs from a two-column resume — [Our Code World](https://ourcodeworld.com/articles/read/6417/index.html); [dev.to ATS test](https://dev.to/resumap/we-ran-the-same-resume-through-4-real-ats-parsers-in-36-layouts-same-text-different-parses-3mfc)
- Parsers often slice tables horizontally across the whole page — [Jobscan](https://www.jobscan.co/blog/resume-tables-columns-ats/)
- Textkernel reports column-aware reading raised clean extraction from 62% to 90% (via a secondary citation; not verified against the original) — [Textkernel blog](https://textkernel.com/learn-support/blog/improving-extraction-from-column-resumes)
- Layout-aware resume pipeline (arXiv 2510.09722): combines the PDF text layer with OCR for image regions, then a YOLOv10 layout model fine-tuned on about 500 resumes. It sorts segments globally and then blocks within each segment, and numbers the lines. The LLM returns line ranges instead of rewritten text, which reduces hallucination. Qwen3-0.6B-SFT scores F1 0.964 on RealResume vs 0.959 for Claude-4 and 0.817 for a commercial parser, at 1.54 s per resume. Production throughput is 240-300 resumes/min — [arXiv 2510.09722](https://arxiv.org/html/2510.09722v1)
- Docling handles layout, reading order, table structure and image classification — [Docling README](https://raw.githubusercontent.com/docling-project/docling/main/README.md)

### Inferences
- Practical OCR-need test per page: (a) chars < about 50 while the page has images, (b) more than about 10-20% non-printable or U+FFFD characters, or a broken font mapping (the text extracts as gibberish), (c) a single image covering more than about 80% of the page. Route only those pages to OCR. The thresholds are suggested starting points and need tuning on real data.
- Headers and footers: drop text repeated across pages in the top or bottom bands (page numbers, a repeated name or contact line), but keep the first occurrence of contact info.
- Embedded images: skip logos and photos for text. Run OCR only on image regions that contain text (for example, skills rendered as graphics).
- Adopt the "line-numbered text + LLM returns spans" pattern from arXiv 2510.09722 to keep extraction grounded.

### Gaps
- I found no published threshold values for detecting garbage text. The thresholds above are heuristics, not sourced figures.

## Q4: What are cost/throughput estimates for 10k, 100k and 1M resumes on CPU vs GPU?

### Takeaway
Extraction is cheap at every scale. The born-digital CPU path costs tens to a few hundred CPU-hours per million resumes, and GPU OCR is only needed for the scanned minority. The downstream LLM parsing step will dominate cost, not extraction.

### Cited Findings
- Per-page speeds: pymupdf4llm 0.091 s, docling 0.762 s, unstructured hi_res 3.0 s, mineru 5.96 s (hardware unspecified) — [opendataloader-bench](https://github.com/opendataloader-project/opendataloader-bench)
- PaddleOCR-VL-1.8: 4.34 pages/s on an A100 — [arXiv 2612.04209](https://arxiv.org/abs/2612.04209)
- olmOCR: $176-200 per 1M pages on L40S-class GPUs — [arXiv 2502.18443v2](https://arxiv.org/html/2502.18443v2); [olmOCR README](https://raw.githubusercontent.com/allenai/olmocr/main/README.md)
- GPU OCR more broadly costs about $65-130 per 1M pages in rental (other models) — [The Decoder](https://the-decoder.com/ocr-models-now-digitize-a-million-pages-for-under-130-as-costs-drop-fivefold-in-18-months/)
- Gemini Flash-Lite about $0.21 per 1k pages; Gemini Flash about $1.93 per 1k pages (third-party estimates) — [rogue-marketing](https://the-rogue-marketing.github.io/cheaper-invoice-parser-gemini-ocr-vs-textract/)

### Inferences
These are my own calculations, assuming 2 pages per resume and 10% of pages needing OCR. Neither assumption is sourced.

| Resumes | Pages | PyMuPDF4LLM CPU (0.09 s/pg) | Docling CPU (0.76 s/pg) | OCR pages (10%) on PaddleOCR-VL A100 (4.34 pg/s) | OCR pages via olmOCR (~$176/M pages) | OCR pages via Gemini Flash-Lite (~$0.21/1k) |
|---|---|---|---|---|---|---|
| 10k | 20k | ~0.5 CPU-h | ~4.2 CPU-h | 2k pages, ~8 GPU-min | ~$0.35 | ~$0.42 |
| 100k | 200k | ~5 CPU-h | ~42 CPU-h | 20k pages, ~1.3 GPU-h | ~$3.5 | ~$4.2 |
| 1M | 2M | ~50 CPU-h | ~422 CPU-h | 200k pages, ~13 GPU-h | ~$35 | ~$42 |

- At typical cloud rates of a few cents per vCPU-hour, the Docling path for 1M resumes is roughly tens of dollars in compute. Parallelism (for example, 16 workers) brings 1M resumes down to about a day. Even an all-VLM path (2M pages at about 4.3 pg/s) is about 128 A100-hours.
- Recommendation: a CPU worker pool (ARQ workers fit the existing stack) for Docling or PyMuPDF plus PaddleOCR, and a single optional GPU worker running PaddleOCR-VL/MinerU for scanned or low-confidence pages, called through vLLM. This architecture follows from the sources' speed figures, not from a published reference design.

### Gaps
- No vendor-neutral, hardware-specified CPU benchmark for Docling was found. The bench hardware is unknown, so the CPU-hour figures could be off by about 2-3x.
- Real resume page counts and the share of scanned resumes are unknown and should be measured on the customer's own corpus.
- I found no sourced 2026 A100/L40S hourly prices beyond the olmOCR paper's basis.
