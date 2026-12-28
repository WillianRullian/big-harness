---
name: session-memory
description: >-
  Manage persistent local session memory in an Obsidian-compatible Markdown vault
  for cross-chat recall, project decisions, intentional patterns, and harness lessons.
  Use when starting work on a recurring project, before running /compact, or when
  annotating session intent so Agent Monitor avoids false positives.
---

# Session Memory (Local Obsidian Vault — Free Plan, Zero MCP)

Store and recall semantic chat memory (the *why*, architectural decisions, and intentional trade-offs) in plain local Markdown files with YAML frontmatter. Open the vault directly in Obsidian (**free plan** — `sync` and `publish` disabled, no third-party plugins or external MCP required).

## Vault Location

Default local path (never commit to Git):
- `~/.gemini/antigravity/scratch/harness_memory` (override with `HARNESS_MEMORY_DIR` or `--vault <path>`).

## When to Recall Memory

At the start of a recurring project or continuation chat:
1. If the vault is a Git repo, pull the latest cross-device notes first (`memory-vault.mjs sync --pull-only`), then run `list` or `search` with the project name to retrieve prior decisions without dumping entire transcripts:
   ```bash
   node "<skills>/session-memory/scripts/memory-vault.mjs" sync --pull-only
   node "<skills>/session-memory/scripts/memory-vault.mjs" list
   node "<skills>/session-memory/scripts/memory-vault.mjs" search "<project-or-topic>"
   ```
2. Read only the specific matching note(s) via `read_file`.

## When to Save Memory

The `Stop` telemetry hook automatically scaffolds a draft note (with inferred `task_type` and metrics, never overwriting existing notes) for root sessions with `>= 5` invocations. To backfill older chats without notes, run `node "<repo>/scripts/analyze-traces.mjs" --backfill-memory`.

Update or save a compact semantic session note:
- Before running `/compact` or closing a milestone on a long session.
- Whenever a workflow choice was **intentional** (e.g., docs-only without build tests, iterative media/UI refinement, broad exploratory research) so Agent Monitor suppresses false positives transparently.

```bash
node "<skills>/session-memory/scripts/memory-vault.mjs" init
node "<skills>/session-memory/scripts/memory-vault.mjs" save-session \
  --session "<conversationId-or-shortId>" \
  --project "<project-slug>" \
  --type "<code|docs|creative-media|research|refactor>" \
  --outcome "<completed|partial|blocked|abandoned>" \
  --intentional "docs-only-no-build,iterative-refinement" \
  --frictions "brief friction note" \
  --lessons "actionable harness lesson" \
  --summary "1-3 concise bullets summarizing outcome"
```

## Frontmatter Contract (Read by Agent Monitor)

| Field | Allowed Values | Effect in `report_engine.mjs` |
| :--- | :--- | :--- |
| `task_type` | `code`, `docs`, `creative-media`, `research`, `refactor` | Classifies session context; `docs`/`creative-media`/`research` auto-suppress non-code `UNVERIFIED_EDITS` |
| `intentional_patterns` | `docs-only-no-build`, `skip-verification-intentional` | Suppresses `UNVERIFIED_EDITS` |
| `intentional_patterns` | `iterative-refinement` | Suppresses `RETRY_HOTSPOTS` |
| `intentional_patterns` | `broad-research-reads` | Suppresses `CONTEXT_POLLUTION` |
| `intentional_patterns` | `long-session-no-compact` | Suppresses `CONTEXT_BLOAT_NO_COMPACT` |
| `real_frictions` | Free text list | Surfaced directly in Agent Monitor report Section 4 |
| `harness_lessons` | Free text list | Surfaced directly in Agent Monitor report Section 4 |

## Syncing Across Devices (Private Git Repo)

To sync `harness_memory` across multiple machines without paid cloud sync, initialize a **separate private** Git repository inside the vault and run:

```bash
node "<skills>/session-memory/scripts/memory-vault.mjs" sync
node "<skills>/session-memory/scripts/memory-vault.mjs" sync --dry-run
node "<skills>/session-memory/scripts/memory-vault.mjs" sync --pull-only
node "<skills>/session-memory/scripts/memory-vault.mjs" sync --no-push -m "chore(memory): milestone notes"
```

Built-in safety gates run automatically before every commit/push:
- Blocks syncing to any public `big-harness` remote URL (`public-harness-guard`).
- Ensures hardened `.gitignore` / `.gitattributes` exist and untracks `.obsidian/workspace*.json`.
- Aborts on unresolved Git conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`) in `.md` files.
- Audits staged diffs for forbidden files, tokens/keys, personal emails, hardcoded user paths, and OS username—auto-unstaging immediately if any blocker is detected.
- Commits locally, runs `git pull --rebase` (with OpenSSL backend on Windows), and pushes only when ahead/new.
- The `Stop` hook also runs this automatically in a detached background process (`15 min` cooldown, `60 s` after scaffolding a new session note; disable with `HARNESS_DISABLE_AUTO_MEMORY_SYNC=1`; sanitized JSON log at `~/.gemini/antigravity/scratch/telemetry_state/memory-sync.log`).
- After saving a milestone or pre-`/compact` note manually, run `memory-vault.mjs sync` so changes propagate promptly across devices.

## Security Rules

- NEVER store API keys, tokens, passwords, `.env` values, raw private prompts, or personal emails in vault notes.
- Keep notes concise (`<= 60` lines) and link related entities with `[[projects/<slug>]]`.
