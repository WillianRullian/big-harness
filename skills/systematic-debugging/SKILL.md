---
name: systematic-debugging
description: >-
  Use this skill whenever investigating a bug, test failure, crash, unexpected behavior,
  regression, or build error. Enforces a disciplined 4-phase root-cause investigation
  protocol before any code fix is attempted.
---

# Systematic Debugging Protocol

Never guess or apply random trial-and-error fixes. Every bug must be diagnosed through four strict phases before modifying production code.

## Phase 1: Reproduce & Gather Evidence
1. **Read the exact error**: Inspect the complete stack trace, logs, compiler output, or failing test output.
2. **Reproduce deterministically**: Identify the exact command, input, or UI action that triggers the failure.
3. **Check recent changes**: Run `git status` and `git diff` / `git log -n 5` to see if recent edits introduced a regression.

## Phase 2: Isolate the Fault Boundary
1. **Trace the data flow**: Follow the bad value backward from where the symptom appears to where it was first produced.
2. **Bisect the pipeline**: At component boundaries (API -> Service -> DB, or Props -> State -> Render), verify what enters and what exits.
3. **Compare working vs. broken**: Identify a similar working case in the codebase and compare assumptions, types, and environment configuration.

## Phase 3: Single Hypothesis Testing
1. **State one explicit hypothesis**: "The failure occurs because X receives Y when Z happens."
2. **Verify minimally**: Use a targeted test, log statement, or debugger check to prove or disprove that single hypothesis.
3. **If disproved (Reflexion Log)**: Revert any temporary diagnostic edits cleanly and append a 1-line entry (`Hypothesis -> Evidence -> Eliminated`) before forming the next hypothesis. Never repeat a disproved hypothesis or stack failed fix attempts on top of each other.

## Phase 4: Root-Cause Fix & Regression Guard
1. **Write a failing test first**: Reproduce the bug in an automated unit or integration test whenever feasible.
2. **Fix the root cause, not the symptom**: Address the underlying state or contract violation rather than masking it with superficial try/catch or null-coalescing workarounds.
3. **Verify green & clean**: Run the reproduction test and the broader test suite to ensure zero regressions.
