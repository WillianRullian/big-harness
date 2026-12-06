# Presentation Themes, Slide Roles & `deck-spec.json` Reference

Load this reference during Phase 1–3 of `presentation-deck` to choose visual tokens, slide structures, and enforce strict copy budgets.

---

## 1. Visual Themes (Verified WCAG AA Contrast)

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

| Role | Best Used For | Suggested 12-Col Layout | Hard Copy Budget |
| :--- | :--- | :--- | :--- |
| `cover` | Opening title, presenter & date | Centered or asymmetric 8+4 hero | Title <= 75 chars, subtitle <= 140 chars |
| `agenda` | Deck roadmap / sections | 3–5 numbered horizontal or stacked cards | Max 5 items, <= 120 chars each |
| `executive-summary` | Top takeaway + 3 supporting pillars | 12-col thesis banner + 3×4-col cards | 1 thesis <= 140 chars + max 4 pillars |
| `kpi-grid` | Metrics, benchmarks & deltas | 2×2, 3×1, or 3×2 metric cards (`tabular-nums`) | Max 6 KPIs; short value + delta label |
| `trend-chart` | Time series, funnel or distribution | 8-col SVG chart + 4-col insight callouts | Max 3 key callout bullets |
| `comparison` | Before/After, A vs. B, build vs. buy | 2×6-col side-by-side cards or table | Max 5 rows/bullets per side |
| `framework` | SWOT, 2×2 matrix, Porter, PEST | 2×2 quadrant grid or 4-col pillars | Max 4 quadrants, <= 4 bullets each |
| `architecture-flow` | System pipeline, agents, data flow | Horizontal 3–5 node SVG diagram + notes | Max 5 stages, concise labels |
| `roadmap` | Phased timeline, quarters, milestones | 3–4 column milestone track | Max 4 phases, <= 4 bullets each |
| `case-study` | Problem -> Solution -> Outcome | 4+4+4 three-step narrative columns | Max 4 bullets per column |
| `risk-matrix` | Risks, severity & mitigations | Structured 3-col table (Risk / Impact / Mitigation) | Max 5 rows |
| `closing` | Next steps, decisions & Q&A | Action-owner grid + clear CTA | Max 4 next steps |

---

## 3. Minimal `deck-spec.json` Schema

```json
{
  "title": "Harness Engineering Rollout",
  "subtitle": "Q1 Architecture & Token Efficiency Plan",
  "language": "en",
  "theme": "technical-dark",
  "audience": "Engineering Leadership",
  "slides": [
    {
      "id": "s1",
      "role": "cover",
      "title": "Orchestrator-First Harness Cuts Context Waste by 60%",
      "subtitle": "Standardizing modular skills, specialist subagents, and live telemetry",
      "meta": "Engineering Review · Q1"
    },
    {
      "id": "s2",
      "role": "kpi-grid",
      "title": "Subagent Delegation Preserves Core Context While Boosting Speed",
      "kpis": [
        { "label": "Cache Efficiency", "value": "76.2%", "delta": "+18% vs baseline" },
        { "label": "Executor Throughput", "value": "375 tok/s", "delta": "8x planner speed" },
        { "label": "Offline Skills", "value": "15", "delta": "Zero cloud lock-in" }
      ],
      "bullets": [
        "Planner reserves reasoning tokens for architecture and verification gates.",
        "Deterministic sensors validate every commit before merge."
      ]
    }
  ]
}
```
