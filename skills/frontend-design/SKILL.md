---
name: frontend-design
description: >-
  Use this skill for visual direction, aesthetic systems, `DESIGN.md` tokens,
  color palettes, typography, layout composition, and component craft in web
  interfaces, dashboards, or landing pages. Focuses on intentional visual polish
  and anti-slop UI design (use `web-design-guidelines` for semantic HTML, WCAG/ARIA,
  keyboard focus, CLS, and technical SEO audits).
---

# Intentional Frontend Design

Craft distinctive, production-grade user interfaces with clear visual hierarchy, cohesive aesthetics, and crisp motion engineering—strictly respecting the project's existing tech stack and design system.

## 1. Visual Direction, Anti-Slop Discipline & `DESIGN.md`
- **Commit to an intentional aesthetic**: Before writing CSS/markup, define the interface's persona (e.g., high-density technical telemetry dashboard, editorial minimalism, warm tactile workspace) and keep every component consistent with it.
- **Avoid "AI slop" anti-patterns**: Do not add unmotivated purple/neon gradients, decorative glow clutter, deeply nested cards-inside-cards, or arbitrary layout drift. Prefer existing project tokens and battle-tested accessible UI primitives already in the repo over fragile custom overlays/selects.
- **Color system with purpose**: Define surface tokens (primary background, elevated surface, subtle border), text hierarchy (primary, muted, subtle), and semantic accents (primary action, success, warning, danger) with verified WCAG AA contrast.
- **Capture `DESIGN.md` for multi-screen apps**: When building or auditing a recurring product, document its tokens (palette, type scale, spacing, radii, motion durations, component patterns) in a local `DESIGN.md` so subsequent changes stay coherent.

## 2. Typography & Spatial Rhythm
- **Expressive typographic scale**: Pair a distinctive display/heading font with a clean, legible body font and a monospace font for code, IDs, and numerical metrics.
- **Micro-typography polish**: Use `text-wrap: balance` on headings, `text-wrap: pretty` on body copy where supported, and `font-variant-numeric: tabular-nums` on counters, tables, and live metrics to prevent jitter.
- **Consistent spacing grid**: Use a systematic spacing scale (4px / 8px base grid) and generous breathing room around focal content.

## 3. Motion Performance & Complete Interactive States
- **Compositor-only animations**: Animate only GPU-composited properties (`transform`, `opacity`). Never animate layout-triggering properties (`width`, `height`, `top`, `left`, `margin`, `padding`) that cause layout thrashing.
- **Bounded, responsive timing**: Keep UI micro-interactions crisp (**150ms–240ms** max with deliberate easing like `cubic-bezier(0.2, 0, 0, 1)`). Never use `transition: all` and never block user input with slow entrance animations.
- **Reduced motion compliance**: Always provide `@media (prefers-reduced-motion: reduce)` fallbacks (disable movement or replace with instant opacity changes).
- **All states covered**: Implement `Default`, `Hover`, `Focus-Visible`, `Active`, `Disabled`, plus `Loading` (skeleton/spinner), `Empty State` (clear call-to-action), and `Error State` (recovery action).
- **Responsive adaptation**: Ensure layouts adapt cleanly from mobile viewports (`375px`) to ultrawide desktops without horizontal overflow.

## 4. Evidence-Based UI Audits
When asked to improve an existing interface, inspect concrete flaws first (visual hierarchy, alignment, contrast, overflow, missing interactive states, janky animations) and fix them systematically rather than performing arbitrary restyling.
