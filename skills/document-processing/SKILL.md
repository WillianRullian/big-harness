---
name: document-processing
description: >-
  Use this skill when programmatically creating, parsing, editing, or converting office
  and document files (PDF, DOCX, XLSX, PPTX) using Python or Node.js scripts with strict
  formatting, formula, and layout verification.
---

# Programmatic Document Processing (PDF, DOCX, XLSX, PPTX)

Handle binary document formats deterministically via code rather than brittle manual formatting, and always verify the generated output.

## Format Tooling Matrix (Prefer Installed Local Libraries)
- **PDF**:
  - *Read/Extract*: `pypdf`, `pdfplumber` (tables/layout), `pymupdf` (`fitz`).
  - *Create/Edit*: `reportlab` or HTML-to-PDF rendering; `pypdf` for merge/split/page extraction.
- **DOCX (Word)**:
  - *Read/Create/Edit*: `python-docx` (or OOXML manipulation when preserving complex tracked changes/styles).
- **XLSX (Excel)**:
  - *Read/Create/Edit*: `openpyxl` (preserves formulas, styles, column widths) or `pandas` for tabular pipelines.
- **PPTX (PowerPoint)**:
  - *Read/Create/Edit*: `python-pptx` with explicit slide layouts, margins, and typography hierarchy.

## Engineering & Quality Guardrails
1. **Excel Formula Integrity (`XLSX`)**:
   - Write real Excel formulas (`=SUM(B2:B20)`) instead of hardcoding calculated totals when dynamic spreadsheets are expected.
   - Apply explicit number/currency/date formats, auto-fit column widths with padding so values never render as `###`, and verify zero `#REF!`, `#DIV/0!`, `#VALUE!`, or `#NAME?` errors.
2. **Visual & Structural Hygiene (`PDF` / `DOCX` / `PPTX`)**:
   - Define consistent margins, heading hierarchy, readable body font sizes, and explicit table column widths to avoid clipped text or awkward page splits.
   - In presentations (`PPTX`), keep slides uncluttered (one key idea per slide, generous whitespace, high-contrast text).
3. **Mandatory Output Verification**:
   - After generating or modifying any file, re-open and parse it programmatically to verify expected sheet names, row counts, text content, page count, and non-zero file size.
   - Never overwrite an original user document destructively unless explicitly requested; write to a clear output path or preserve a backup.
