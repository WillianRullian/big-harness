# Modern "Anti-AI" Presentation Templates & Editorial Layouts

Load this reference to give decks a studio-crafted, human editorial feel instead of generic AI templates.

---

## 1. Five Modern Anti-AI Templates (CSS Tokens + PPTX Hex)

| Template ID | Aesthetic Inspiration | BG / Surface | FG / Muted | Hairline | Single Accent | Typography Pairing (Offline-Safe) | Radius & Whitespace |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `swiss-editorial` | International Typographic Style | `#F5F4F0` / `#FFFFFF` | `#111111` / `#52525B` | `#D4D4D8` (`1px`) | `#DC2626` (Swiss Red) or `#1D4ED8` | `Helvetica Neue, Inter, Arial` + `JetBrains Mono, Consolas` | `0px` sharp corners; `>= 40%` negative space |
| `studio-paper` | Kinfolk / Editorial Pitch | `#FAF8F4` / `#FFFFFF` | `#1C1917` / `#57534E` | `#E7E5E4` (`1px`) | `#B45309` (Warm Ochre) | `Georgia, Instrument Serif, serif` (display) + `Inter, Segoe UI, sans-serif` | `2px–4px` crisp; generous editorial margins |
| `linear-monochrome` | Linear / Vercel Dark | `#0B0C0E` / `#14161A` | `#F4F4F5` / `#9CA3AF` | `rgba(255,255,255,0.10)` | `#38BDF8` (Crisp Cyan) | `Inter, Segoe UI, sans-serif` + `JetBrains Mono, Consolas` | `8px` subtle cards; zero neon purple/glows |
| `consulting-exhibit` | McKinsey / BCG Exhibit | `#FFFFFF` / `#F8FAFC` | `#0F172A` / `#475569` | `#CBD5E1` (`1px`) | `#0369A1` (Exhibit Blue) | `Segoe UI, Arial, sans-serif` + `tabular-nums` | `4px` frames; Action Title + Exhibit + Source |
| `keynote-poster` | Apple Keynote Contrast | Alternates `#FFFFFF` & `#09090B` | `#09090B` / `#52525B` (light) · `#FAFAFA` / `#A1A1AA` (dark) | `rgba(128,128,128,0.22)` | `#2563EB` or `#059669` | `SF Pro Display, Segoe UI, sans-serif` (weight `700`/`800` tight) | `0px–12px`; `>= 50%` active whitespace |

---

## 2. Eight Asymmetric Layout Archetypes (`layoutArchetype`)

Never repeat the same `layoutArchetype` on two consecutive slides, and avoid the "3–4 identical rounded cards with circular icons" cliché.

| Archetype | 12-Column Grid Blueprint | Best Narrative Role | Visual Signature |
| :--- | :--- | :--- | :--- |
| `cover-editorial` | `grid-template-columns: repeat(12, 1fr)` — title cols `1 / 9`, metadata cols `10 / 13` bottom-aligned | `cover` | Left-aligned massive title (`clamp(2.8rem, 5vw, 4.5rem)`), `1px` top rule, zero stock clutter |
| `split-4-8` | Left sticky rail cols `1 / 5` (takeaway + context) · Right evidence cols `5 / 13` | `agenda`, `executive-summary`, `comparison` | Clear asymmetry; right side holds 2–4 clean text rows separated by `1px` hairlines |
| `bento-7-5` | Hero block cols `1 / 8` spanning 2 rows · 2 stacked secondary modules cols `8 / 13` | `kpi-grid`, `case-study`, `framework` | Intentional scale hierarchy (`hero` module 2× larger than supporting modules) |
| `exhibit-tufte` | Top Action Title (`1 / 13`) · Center inline SVG chart (`1 / 9`) · Callout column (`9 / 13`) · Footer source | `trend-chart`, `kpi-grid` | Maximum data-ink ratio; direct labels on chart lines/bars; zero separate legend box |
| `statement-poster` | Single centered or offset focal zone (`2 / 11`), vertical center | `executive-summary`, `closing` | One monumental metric or 8–12 word thesis surrounded by `>= 50%` negative space |
| `editorial-spread` | `60% / 40%` (`1 / 8` and `8 / 13`) separated by a `1px` vertical hairline | `case-study`, `framework` | Magazine pull-quote in serif or heavy sans on left; crisp 3-bullet breakdown on right |
| `table-clean` | Full-width (`1 / 13`) horizontal-rule-only table (`border-bottom: 1px solid hairline`) | `comparison`, `risk-matrix` | Zero vertical gridlines, zero zebra-striping glare, right-aligned `tabular-nums` |
| `timeline-track` | Horizontal `1px` structural track across cols `1 / 13` with `3–5` numbered nodes (`01`..`05`) | `roadmap`, `architecture-flow` | Sequence clarity with staggered milestones above/below or clean columns |

---

## 3. Tufte / McKinsey SVG Chart Rules

1. **Direct Data Labeling**: Place series names and key values right at the end of lines or inside/above bars—never force viewers to scan back and forth to a separate legend.
2. **Gray + One Accent**: Render baseline or competitor series in muted neutral gray (`#94A3B8` / `#CBD5E1`) and highlight **only the focal series or inflection point** with the template's single accent color.
3. **Maximize Data-Ink Ratio**: Remove 3D effects, heavy drop shadows, diagonal axis labels, and dark box grids. Use at most 2–3 faint horizontal reference hairlines (`opacity: 0.2`).

---

## 4. Deck Cadence & Pacing ("So What?" Rhythm)

Alternate **dense evidence slides** with **open breathing slides** so cognitive load stays low:

```text
[s1: cover-editorial] -> [s2: statement-poster] -> [s3: split-4-8] -> [s4: exhibit-tufte] -> [s5: bento-7-5] -> [s6: table-clean] -> [s7: timeline-track] -> [s8: statement-poster / closing]
```

- **Rule of Thumb**: Never place two `bento-7-5` or two `table-clean` slides back-to-back.
- **Title Discipline**: Every content slide passes the **"So What?" test** — its title states the concrete takeaway, never a topic label.
