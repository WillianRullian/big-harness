---
name: document-processing
description: >-
  Use this skill when programmatically extracting, parsing, converting, or generating
  tabular/document files (PDF, DOCX, XLSX, CSV, or raw PPTX data exports) via Python
  or Node.js scripts (use `presentation-deck` for narrative slide decks).
---

# Programmatic Document Processing (PDF, DOCX, XLSX, PPTX)

Handle binary document formats deterministically via code rather than brittle manual formatting, and always verify the generated output.

## Format Tooling Matrix (Prefer Installed Local Libraries)
- **PDF**:
  - *Read/Extract*: `pypdf`, `pdfplumber` (tables/layout), `pymupdf` (`fitz`).
  - *Create/Edit*: `reportlab` or offline local HTML-to-PDF rendering (zero external network fetches); `pypdf` for merge/split/page extraction.
- **DOCX (Word)**:
  - *Read/Create/Edit*: `python-docx` (or OOXML manipulation when preserving complex tracked changes/styles).
- **XLSX (Excel)**:
  - *Read/Create/Edit*: `openpyxl` (preserves formulas, styles, column widths) or `pandas` for tabular pipelines.
- **PPTX (PowerPoint)**:
  - *Read/Create/Edit*: `python-pptx` with explicit slide layouts, margins, and typography hierarchy.

## Engineering & Quality Guardrails
1. **Excel Formula Integrity & Injection Guards (`XLSX` / `CSV`)**:
   - Write real Excel formulas (`=SUM(B2:B20)`) instead of hardcoding calculated totals when dynamic spreadsheets are expected, and sanitize untrusted string cells (`=`, `+`, `-`, `@`, `\t`, `\r`) to block CSV/formula injection.
   - Treat untrusted OOXML/XML inputs defensively (disable external entities/XXE, strip or reject unexpected macros `.xlsm`/`.docm`).
   - Apply explicit number/currency/date formats, auto-fit column widths with padding so values never render as `###`, and verify zero `#REF!`, `#DIV/0!`, `#VALUE!`, or `#NAME?` errors.
2. **Visual & Structural Hygiene (`PDF` / `DOCX` / `PPTX`)**:
   - Define consistent margins, heading hierarchy, readable body font sizes, and explicit table column widths to avoid clipped text or awkward page splits.
   - In presentations (`PPTX`), keep slides uncluttered (one key idea per slide, generous whitespace, high-contrast text).
3. **Mandatory Output Verification**:
   - After generating or modifying any file, re-open and parse it programmatically to verify expected sheet names, row counts, text content, page count, and non-zero file size.
   - On Windows, close file handles explicitly (context managers / `wb.close()`) before re-reading or replacing outputs to avoid `PermissionError` file locks, and never overwrite an original user document destructively unless explicitly requested.
