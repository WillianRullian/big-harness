---
name: presentation-deck
description: >-
  Use this skill when creating, structuring, or redesigning slide decks, pitch decks,
  executive briefings, technical presentations, or interactive HTML/PPTX/PDF decks from
  notes, documents, or prompts. Enforces data-first planning (`deck-spec.json`), copy
  budgets, interactive offline HTML Web Decks, and editable PPTX export. Do not use for
  parsing/extracting existing binary office files, spreadsheets, or DOCX/PDF text; use
  `document-processing` for those.
---

# Presentation Deck Architect

Produce clean, executive-ready presentations using a **spec-first, artifact-as-editor** workflow that prevents text overflow, generic AI slide clutter, and uneditable outputs.

## Phase 1: Quick Alignment Gate
Before drafting slides, confirm (or explicitly state assumptions when the user delegates everything):
1. **Audience & Decision Goal**: Who is watching and what must they decide or remember?
2. **Target Language**: Match the user's conversation language across every slide, chart label, and closing note (zero residual template strings).
3. **Visual Theme**: Pick one cohesive theme from [references/layouts-and-themes.md](./references/layouts-and-themes.md) (or align to the project's `DESIGN.md`).
4. **Delivery Format**:
   - **Interactive HTML Web Deck** (default): Offline 16:9 presentation with built-in editing/theme controls and print-to-PDF support.
   - **Editable `.pptx`**: Native editable PowerPoint file generated programmatically from the same spec.
   - **PDF**: Vector-crisp 16:9 export from the HTML deck.
5. **Media Strategy**: Prefer crisp inline SVG diagrams, data charts, and geometric callouts over ungrounded stock images unless the user provides real assets or requests image generation.

## Phase 2: Data-First Planning (`deck-spec.json`)
Never jump straight into raw HTML or PPTX code. Write a structured `deck-spec.json` first:
1. Assign each slide an explicit **narrative role** (`cover`, `agenda`, `executive-summary`, `kpi-grid`, `trend-chart`, `comparison`, `framework`, `architecture-flow`, `roadmap`, `case-study`, `risk-matrix`, `closing`) — see [references/layouts-and-themes.md](./references/layouts-and-themes.md).
2. Write **action titles** (the takeaway/conclusion, not a generic label like "Overview").
3. Enforce **one core idea per slide** and strict **copy budgets** (title <= 75 chars, subtitle <= 140 chars, max 5 bullets per slide, <= 120 chars per bullet, max 4–6 KPI cards).
4. Validate the spec deterministically before rendering:
   ```bash
   node <skill-root>/scripts/validate-deck-spec.mjs deck-spec.json
   ```

## Phase 3: Render the Deliverable

### A. Interactive HTML Web Deck (Default — Offline, Zero Cloud Dependencies)
Build a self-contained 16:9 deck (`index.html` + local CSS/JS or single-file bundle) with:
- **Navigation & Presentation Mode**: Arrow keys / Spacebar, slide counter, collapsible thumbnail rail, fullscreen presentation mode (`F`), and URL hash sync (`#slide-3`).
- **Lightweight Per-Slide Editor Console**: Toggleable toolbar (`E`) allowing live inline text edits (`contenteditable`), theme/light-dark switching, density adjustment (`compact` / `comfortable`), and one-click `Print / Save PDF` (`@page { size: 13.333in 7.5in; margin: 0; }`).
- **Visual & Motion Discipline**: High-contrast WCAG AA palette, `tabular-nums` for metrics, clean inline SVG charts/diagrams, compositor-only transitions (`transform`/`opacity` <= 200ms), and `prefers-reduced-motion` support.

### B. Editable PPTX Export (When `.pptx` / PowerPoint Is Requested)
Generate directly from `deck-spec.json` using `python-pptx` (Python) or `pptxgenjs` (Node.js) on a 16:9 canvas (`13.333" x 7.5"`):
- Keep **all text, tables, shapes, and charts natively editable** — never flatten text slides into raster screenshots.
- Mirror the selected theme's palette, font hierarchy, margins (`>= 0.5"`), and grid alignment consistently across every slide.

## Phase 4: Mandatory Verification Gate ("Sensor")
Before delivering:
1. Confirm `validate-deck-spec.mjs` exited with code `0` (zero copy-budget breaches or placeholder strings).
2. For **HTML Web Decks**: verify clean rendering at 16:9 (`1280x720` / `1920x1080`) with zero text clipping, zero horizontal overflow, and zero console errors.
3. For **`.pptx` / `.pdf`**: re-open programmatically to verify exact slide/page count, non-empty text content, and non-zero file size.
