---
name: verification-before-completion
description: >-
  Use this skill before claiming any coding task, bug fix, build, or refactor is complete.
  Acts as a post-action sensor requiring fresh, empirical command output proving the
  solution works and introduces no regressions.
---

# Verification Before Completion ("Sensor" Gate)

Never claim a task is "done", "fixed", or "working" based on inspection alone. Always run the relevant verification sensors and inspect their actual output in the current turn.

## Mandatory Verification Checklist

1. **Build / Compile / Syntax Check**
   - Run the project's compiler, typechecker (`tsc --noEmit`, `pyright`, `mypy`, `cargo check`, `go build`), or syntax validator.
   - Confirm zero new errors or broken imports.

2. **Automated Test Execution**
   - Run the unit/integration test suite covering the modified module.
   - Verify the exit code is `0` and read the summary of passed/failed tests.

3. **Linter & Formatting Check**
   - If the project configures a linter (`eslint`, `ruff`, `clippy`, `biome`), run it on the touched files.

4. **Runtime / UI Smoke Check (when applicable)**
   - For CLI tools or scripts: execute with representative input and verify stdout/stderr.
   - For web/UI changes: verify the server starts cleanly and inspect the rendered UI or endpoint response.

5. **Git Diff Hygiene**
   - Run `git status` and `git diff --stat` (if inside a git repository) to ensure no temporary debug logs, stray scratch files, or unintended edits remain.

## Reporting Standard
When reporting completion to the user, briefly cite the exact verification command(s) executed and their outcome.
