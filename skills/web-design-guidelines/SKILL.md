---
name: web-design-guidelines
description: >-
  Use this skill for semantic HTML, WCAG/ARIA accessibility, keyboard navigation,
  form labeling, CLS/network-waterfall rendering performance, and technical SEO /
  Open Graph metadata on web pages. Focuses on web engineering compliance and
  standards (use `frontend-design` for visual direction, `DESIGN.md`, and aesthetic craft).
---

# Web Engineering, Accessibility & Metadata Guidelines

## 1. Semantic HTML & Accessibility (a11y)
- **Use native elements first**: Use `<button>` for actions, `<a href>` for navigation, and `<main>`, `<nav>`, `<header>`, `<section>` landmarks. Never attach click handlers to bare `<div>` or `<span>` elements without keyboard support and ARIA roles.
- **Accessible names & live feedback**: Every icon-only button or control must have an explicit `aria-label` (or visually hidden label). Announce dynamic status updates and validation errors via `aria-live="polite"` or `role="alert"`.
- **Keyboard & Focus management**: Every interactive control must be reachable via `Tab` and show a clear `:focus-visible` ring. Modals, popovers, and drawers must trap focus, close on `Escape`, and restore focus to the triggering element on close.
- **Forms & Labels**: Every `<input>`, `<select>`, and `<textarea>` must have an associated `<label>` (or `aria-label`), explicit `type`/`autocomplete` attributes, and inline validation messages linked via `aria-describedby`.

## 2. Performance, Motion & Rendering Hygiene
- **Eliminate network waterfalls**: Parallelize independent data fetches (`Promise.all`) and prefetch critical assets.
- **Prevent Cumulative Layout Shift (CLS)**: Always specify explicit dimensions (`width`/`height` or `aspect-ratio`) on images, videos, charts, and dynamic containers.
- **Compositor-safe motion**: Restrict CSS/JS transitions to `transform` and `opacity` with explicit property lists (never `transition: all`), avoid lingering `will-change` declarations, and wrap non-essential animations in `@media (prefers-reduced-motion: reduce)` fallbacks.

## 3. Document Metadata & Technical SEO (Public Web Pages)
When building public-facing pages, landing pages, or content sites, verify:
- **Core document tags**: Valid `<html lang="...">`, responsive viewport meta, unique descriptive `<title>`, concise `<meta name="description">`, and `<link rel="canonical">` where applicable.
- **Social sharing & structured data**: Configure Open Graph (`og:title`, `og:description`, `og:image`, `og:type`), Twitter/X card metadata, and clean JSON-LD (`application/ld+json`) when relevant to the page type.
