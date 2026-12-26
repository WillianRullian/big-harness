---
name: web-design-guidelines
description: >-
  Semantic HTML, ARIA, WCAG 2.2 AA compliance, keyboard focus, target sizes,
  CLS prevention, network hygiene, and technical SEO / Open Graph metadata.
---

# Web Engineering, Accessibility & Metadata Guidelines

## 1. Semantic HTML & WCAG 2.2 AA Accessibility
- **Use native elements first**: Use `<button>` for actions, `<a href>` for navigation, and `<main>`, `<nav>`, `<header>`, `<section>` landmarks. Never attach click handlers to bare `<div>` or `<span>` elements without keyboard support and ARIA roles.
- **Accessible names & live feedback**: Every icon-only button or control must have an explicit `aria-label` (or visually hidden label); every `<img>` requires meaningful `alt`. Announce dynamic status updates and validation errors via `aria-live="polite"` or `role="alert"`.
- **Keyboard, Focus Not Obscured & Modals**: Every interactive control must be reachable via `Tab` with a crisp `:focus-visible` ring (`>= 2px`) never hidden behind sticky headers/footers. Modals, popovers, and drawers must trap focus, close on `Escape`, and restore focus to the trigger.
- **Target size & pointer alternatives**: Keep interactive targets `>= 24×24px` (`40×40px+` preferred on touch) and provide single-click alternatives for drag-and-drop or swipe interactions.
- **Forms & Labels**: Pair every `<input>`, `<select>`, and `<textarea>` with a `<label>` (or `aria-label`), explicit `type`/`autocomplete`, and inline errors linked via `aria-describedby`.

## 2. Performance, Motion & Rendering Hygiene
- **Eliminate network waterfalls**: Parallelize independent fetches (`Promise.all`) and prefetch critical assets.
- **Prevent Cumulative Layout Shift (CLS)**: Specify explicit dimensions (`width`/`height` or `aspect-ratio`) on images, videos, charts, and dynamic containers.
- **Compositor-safe motion**: Restrict CSS/JS transitions to `transform` and `opacity` (never `transition: all`), avoid lingering `will-change`, and honor `@media (prefers-reduced-motion: reduce)`.

## 3. Automated Compliance Check
Run the harness HTML/CSS/WCAG sensor before completing web changes:
```bash
node ../frontend-design/scripts/audit-design-tokens.mjs <file-or-dir>
```
See [audit-design-tokens.mjs](../frontend-design/scripts/audit-design-tokens.mjs) (flags clickable non-semantic `<div>`/`<span>`, unlabeled icon buttons, missing `alt`/`lang`/`viewport`, low contrast, and unsafe transitions).

## 4. Document Metadata & Technical SEO (Public Web Pages)
- **Core document tags**: Valid `<html lang="...">`, responsive viewport meta, unique `<title>`, concise `<meta name="description">`, and `<link rel="canonical">` where applicable.
- **Social sharing & structured data**: Configure Open Graph (`og:title`, `og:description`, `og:image`, `og:type`), Twitter/X card metadata, and clean JSON-LD (`application/ld+json`) when relevant.
