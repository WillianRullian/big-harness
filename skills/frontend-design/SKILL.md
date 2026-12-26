---
name: frontend-design
description: >-
  Visual direction, W3C DTCG design tokens, typography, color palettes,
  responsive composition, anti-slop craft, and token/contrast auditing for UIs.
---

# Intentional Frontend Design

Craft distinctive, production-grade user interfaces with clear visual hierarchy, cohesive aesthetics, and crisp motion engineering—strictly respecting the project's existing tech stack and design system.

## 1. Visual Direction, Anti-Slop Discipline & `DESIGN.md`
- **Commit to an intentional aesthetic**: Before writing CSS/markup, define the interface's persona (e.g., high-density technical telemetry dashboard, editorial minimalism, warm tactile workspace) and keep every component consistent with it.
- **Avoid "AI slop" anti-patterns**: Do not add unmotivated purple/neon gradients, decorative glow clutter, deeply nested cards-inside-cards, or arbitrary layout drift. Prefer existing project tokens and battle-tested accessible UI primitives already in the repo over fragile custom overlays/selects.
- **Avoid harsh pure black in dark mode**: Use stepped charcoal/slate surfaces with subtle translucent borders instead of `#000000`.
- **Capture `DESIGN.md` for multi-screen apps**: Document palette, type scale, spacing, radii, motion durations, and component patterns in a local `DESIGN.md` so subsequent changes stay coherent.

## 2. W3C DTCG Semantic Tokens
Prevent token drift by separating raw primitives from semantic intent using W3C Design Tokens Community Group (DTCG) format:
- Use `$value`, `$type`, and `$description` on tokens.
- Reference primitives via aliases (`{palette.slate.900}`) inside semantic roles (`color.bg.surface`, `color.fg.primary`, `color.feedback.error`).
- Components consume semantic tokens only—avoid scattering hardcoded hex codes outside token declarations.

## 3. Typography, Spatial Rhythm & Responsive Matrix
- **Expressive typographic scale**: Pair a distinctive display/heading font with a clean body font and monospace for code, IDs, and numerical metrics (`font-variant-numeric: tabular-nums`).
- **Micro-typography polish**: Use `text-wrap: balance` on headings, `text-wrap: pretty` on body copy, and a strict **4px / 8px** spacing grid.
- **Multi-viewport & theme verification**: Verify layouts and tokens across `375px`, `768px`, and `1440px` in both **Light** and **Dark** themes with zero horizontal overflow.

## 4. Motion Performance & Interactive States
- **Compositor-only animations**: Animate only `transform` and `opacity` (**150ms–240ms** with deliberate easing like `cubic-bezier(0.2, 0, 0, 1)`). Never use `transition: all` or animate layout properties (`width`, `height`, `top`, `left`, `margin`, `padding`).
- **Reduced motion compliance**: Always wrap animations in `@media (prefers-reduced-motion: reduce)` fallbacks.
- **All states covered**: Implement `Default`, `Hover`, `Focus-Visible`, `Active`, `Disabled`, `Loading` (skeleton), `Empty` (clear CTA), and `Error` (recovery action).

## 5. Executable Design Sensor
Run the bundled zero-dependency Node.js auditor on CSS, HTML, or W3C DTCG token JSON before closing UI work:
```bash
node ./scripts/audit-design-tokens.mjs <file-or-dir> [--strict] [--json]
```
See [audit-design-tokens.mjs](./scripts/audit-design-tokens.mjs) (validates WCAG 2.2 AA contrast including `oklch()`, DTCG aliases, compositor-only transitions, `prefers-reduced-motion`, dark-mode `#000000`, `:focus-visible`, token drift, and semantic HTML).
