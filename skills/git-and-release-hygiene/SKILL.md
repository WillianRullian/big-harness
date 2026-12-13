---
name: git-and-release-hygiene
description: >-
  Use this skill when preparing commits, splitting pull requests, auditing diffs
  before push, tagging releases, or managing SemVer changelogs. Enforces atomic
  Conventional Commits, secret/PII diff hygiene, and safe release/rollback checklists.
---

# Git & Release Hygiene

Keep repository history clean, reviewable, secret-free, and safe to revert.

## 1. Atomic Commits & PR Splitting
- **Single-purpose commits**: Keep each commit focused on one cohesive unit (one bugfix, one module, or one skill) so `git bisect` and `git revert` stay surgical.
- **Conventional Commits**: Use clear prefixes (`feat(scope):`, `fix(scope):`, `refactor(scope):`, `test(scope):`, `docs:`, `chore:`) with imperative subjects describing *why* or *what* changed.
- **Split large changes**: Separate mechanical refactors, dependency bumps, and behavioral changes into distinct commits or stacked PRs.

## 2. Pre-Commit & Pre-Push Diff Hygiene
Before staging, committing, or pushing:
1. Run `git status -s` and `git diff --cached --stat` to verify only intended files are staged.
2. Scan staged diffs for secrets, API keys, `.env` files, runtime state (`telemetry_state.json`, `transcript*.jsonl`), OS usernames, personal emails, or hardcoded local paths.
3. Verify no debug artifacts (`console.log` spam, commented-out blocks, temporary scratch files) leaked into the diff.
4. Confirm tests and linters ran cleanly *after* the final edit (`verification-before-completion`).

### Executable Pre-Commit Sensor
Run the bundled Node.js diff auditor against staged changes before committing:
```bash
node ./scripts/audit-diff.mjs --repo .
```
See [audit-diff.mjs](./scripts/audit-diff.mjs) (blocks forbidden/runtime files, secrets, PII, and hardcoded user paths; warns on debug leftovers and oversized diffs).

## 3. Safe Releases, SemVer & Rollback
- **SemVer discipline**: Bump `MAJOR` for breaking public contracts, `MINOR` for backward-compatible features, `PATCH` for fixes; keep lockfiles and manifest versions aligned.
- **Release checklist**: Clean working tree -> full build/test green -> updated changelog/release notes from actual commits -> annotated tag (`git tag -a vX.Y.Z`) -> verified rollback path.
- **Never rewrite shared history destructively**: Avoid `git push --force` on `main` or shared branches (use `--force-with-lease` only on personal feature branches when explicitly requested).
