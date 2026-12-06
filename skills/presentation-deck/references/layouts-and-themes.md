# Presentation Themes, Slide Roles & `deck-spec.json` Reference

Load [references/modern-templates.md](./modern-templates.md) first for the 5 primary "Anti-AI" editorial templates and 8 asymmetric layout archetypes. Use this file for the base theme fallbacks, the 12 narrative slide roles, and the `deck-spec.json` contract.

---

## 1. Visual Templates & Base Themes (WCAG AA Verified)

- **Primary Modern Anti-AI Templates** (see [modern-templates.md](./modern-templates.md)):
  `swiss-editorial`, `studio-paper`, `linear-monochrome`, `consulting-exhibit`, `keynote-poster`
- **Base Fallback Themes**:

| Theme ID | Mood & Best Fit | Background (`bg`) | Surface (`card`) | Text (`fg` / `muted`) | Primary Accent | Secondary Accent |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `executive-minimal` | Clean board & product decks | `#F8FAFC` | `#FFFFFF` | `#0F172A` / `#475569` | `#0369A1` | `#0F766E` |
| `technical-dark` | Engineering, AI & architecture | `#0B1120` | `#111827` | `#F1F5F9` / `#94A3B8` | `#38BDF8` | `#34D399` |
| `editorial-warm` | Strategy, narratives & pitch | `#FAF8F5` | `#FFFFFF` | `#1C1917` / `#57534E` | `#C2410C` | `#0F766E` |
| `data-slate` | BI, analytics & financial reviews | `#F1F5F9` | `#FFFFFF` | `#0F172A` / `#475569` | `#1D4ED8` | `#B45309` |
| `product-launch` | High-contrast monochrome hero | `#09090B` | `#18181B` | `#FAFAFA` / `#A1A1AA` | `#22D3EE` | `#F43F5E` |
| `academic-clean` | Research papers, theses & docs | `#FFFFFF` | `#F8FAFC` | `#111827` / `#4B5563` | `#1E40AF` | `#6D28D9` |

---

## 2. Slide Roles (12-Column 16:9 Grid) & Copy Budgets

| Role | Best Used For | Suggested `layoutArchetype` | Hard Copy Budget |
| :--- | :--- | :--- | :--- |
| `cover` | Opening title, presenter & date | `cover-editorial` | Title <= 75 chars, subtitle <= 140 chars |
| `agenda` | Deck roadmap / sections | `split-4-8` | Max 5 items, <= 120 chars each |
| `executive-summary` | Top takeaway + supporting pillars | `statement-poster` or `split-4-8` | 1 thesis <= 140 chars + max 4 pillars |
| `kpi-grid` | Metrics, benchmarks & deltas | `bento-7-5` or `exhibit-tufte` | Max 6 KPIs; short value + delta label |
| `trend-chart` | Time series, funnel or distribution | `exhibit-tufte` | Max 3 key callout bullets |
| `comparison` | Before/After, A vs. B, build vs. buy | `table-clean` or `split-4-8` | Max 5 rows/bullets per side |
| `framework` | SWOT, 2×2 matrix, Porter, PEST | `bento-7-5` or `editorial-spread` | Max 4 quadrants, <= 4 bullets each |
| `architecture-flow` | System pipeline, agents, data flow | `timeline-track` or `exhibit-tufte` | Max 5 stages, concise labels |
| `roadmap` | Phased timeline, quarters, milestones | `timeline-track` | Max 4 phases, <= 4 bullets each |
| `case-study` | Problem -> Solution -> Outcome | `editorial-spread` or `bento-7-5` | Max 4 bullets per column |
| `risk-matrix` | Risks, severity & mitigations | `table-clean` | Max 5 rows |
| `closing` | Next steps, decisions & Q&A | `statement-poster` | Max 4 next steps |

---

## 3. Modern `deck-spec.json` Schema (With `template` & `layoutArchetype`)

```json
{
  "title": "Harness Engineering Rollout",
  "subtitle": "Q1 Architecture & Token Efficiency Plan",
  "language": "en",
  "template": "swiss-editorial",
  "audience": "Engineering Leadership",
  "slides": [
    {
      "id": "s1",
      "role": "cover",
      "layoutArchetype": "cover-editorial",
      "title": "Orchestrator-First Harness Cuts Context Waste by 60%",
      "subtitle": "Standardizing modular skills, specialist subagents, and live telemetry",
      "meta": "Engineering Review · Q1"
    },
    {
      "id": "s2",
      "role": "kpi-grid",
      "layoutArchetype": "exhibit-tufte",
      "title": "Delegation Preserves Core Context While Boosting Throughput 8x",
      "kpis": [
        { "label": "Cache Efficiency", "value": "76.2%", "delta": "+18% vs baseline" },
        { "label": "Executor Throughput", "value": "375 tok/s", "delta": "8x planner speed" },
        { "label": "Offline Skills", "value": "15", "delta": "Zero cloud lock-in" }
      ],
      "source": "Internal Agent Monitor Telemetry · Q1"
    },
    {
      "id": "s3",
      "role": "executive-summary",
      "layoutArchetype": "split-4-8",
      "title": "Three Deterministic Gates Eliminate Unverified Edits Before Merge",
      "bullets": [
        "Context-mapper isolates wide repo reads into sub-400-word blueprints.",
        "Design-architect locks WCAG 2.2 AA tokens before UI coding starts.",
        "Automated pre-commit sensors block PII leaks and broken schemas."
      ]
    }
  ]
}
```
