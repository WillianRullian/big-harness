---
name: presentation-deck
description: >-
  Use this skill when creating, structuring, or redesigning slide decks, pitch decks,
  executive briefings, technical presentations, or interactive HTML/PPTX/PDF decks from
  notes, documents, or prompts. Enforces data-first planning (`deck-spec.json`), modern
  anti-AI editorial templates, copy budgets, offline HTML Web Decks, and editable PPTX
  export. Do not use for parsing/extracting existing binary office files, spreadsheets, or
  DOCX/PDF text; use `document-processing` for those.
---

# Presentation Deck Architect

Produce studio-grade, human-looking presentations using a **spec-first, artifact-as-editor** workflow that eliminates "AI slide slop", text overflow, and uneditable outputs.

## Phase 1: Quick Alignment Gate
Before drafting slides, confirm (or explicitly state assumptions when delegated):
1. **Audience & Decision Goal**: Who is watching and what must they decide or remember?
2. **Target Language**: Match the user's conversation language across every slide, chart label, and footer (zero residual template strings).
3. **Modern Anti-AI Template**: Pick one cohesive template from [references/modern-templates.md](./references/modern-templates.md) (`swiss-editorial`, `studio-paper`, `linear-monochrome`, `consulting-exhibit`, or `keynote-poster`) — or align to the project's `DESIGN.md`.
4. **Delivery Format**:
   - **Interactive HTML Web Deck** (default): Offline 16:9 deck with inline editor, theme switch, and PDF print support.
   - **Editable `.pptx`**: Native editable PowerPoint file generated from the same spec.
   - **PDF**: Vector-crisp 16:9 export from the HTML deck.
5. **Media Strategy**: Prefer clean inline SVG diagrams, Tufte-style charts, and asymmetric typography over decorative stock clutter.

## Phase 2: Data-First Planning (`deck-spec.json`)
Structure the narrative using **SCQA** (*Situation -> Complication -> Question -> Answer*) and the **Pyramid Principle** (*conclusion first*) in `deck-spec.json` before rendering:
1. Assign each slide a **narrative `role`** and a **`layoutArchetype`** from [references/modern-templates.md](./references/modern-templates.md). Never repeat the same `layoutArchetype` on consecutive slides.
2. Write **Action Titles** (the takeaway/conclusion, never generic labels like "Overview" or "Introduction").
3. Enforce **one core idea per slide** and strict **copy budgets** (title <= 75 chars, subtitle <= 140 chars, max 5 bullets, <= 120 chars per bullet, max 6 KPIs).
4. Validate deterministically before rendering:
   ```bash
   node <skill-root>/scripts/validate-deck-spec.mjs deck-spec.json
   ```

## Anti-AI Design & Copy Discipline (Mandatory)
- **Banned AI Patterns**: No repetitive 3–4 equal rounded cards with circular icons across slides; no decorative emojis in titles or bullets; no unmotivated purple/cyan gradients; no mechanical ALL-CAPS eyebrow labels above every headline; no empty buzzwords (*"Revolutionizing"*, *"Synergy"*, *"Game-changer"*, *"Revolucionando"*, *"Solução inovadora"*).
- **Required Editorial Craft**: Reserve `>= 35%` active negative space; use asymmetric 12-column grids (`split-4-8`, `bento-7-5`, `editorial-spread`); use neutral grays + **one functional accent color**; render Tufte-style SVG charts (direct in-line labels, no separate legend boxes, no 3D).

## Phase 3: Render the Deliverable

### A. Interactive HTML Web Deck (Default — Offline)
Build a self-contained 16:9 deck (`index.html` + local CSS/JS) with:
- **Navigation & Presentation Mode**: Arrow keys / Spacebar, slide counter, collapsible thumbnail rail, fullscreen (`F`), URL hash (`#slide-3`).
- **Lightweight Per-Slide Console (`E`)**: Live inline text edit (`contenteditable`), light/dark toggle, density (`compact` / `comfortable`), and `Print / Save PDF` (`@page { size: 13.333in 7.5in; margin: 0; }`).
- **Visual & Motion Discipline**: WCAG AA contrast, `tabular-nums`, compositor-only transitions (`transform`/`opacity` <= 200ms), and `prefers-reduced-motion`.

### B. Editable PPTX Export (When `.pptx` Is Requested)
Generate from `deck-spec.json` via `python-pptx` or `pptxgenjs` on 16:9 (`13.333" x 7.5"`), keeping all text, tables, shapes, and charts natively editable with `>= 0.5"` margins.

## Phase 4: Mandatory Verification Gate ("Sensor")
1. Confirm `validate-deck-spec.mjs` exited with code `0`.
2. For **HTML Web Decks**: verify clean rendering at `1280x720` / `1920x1080` with zero clipping, zero horizontal overflow, and zero console errors.
3. For **`.pptx` / `.pdf`**: re-open programmatically to verify exact slide/page count and non-empty text.
