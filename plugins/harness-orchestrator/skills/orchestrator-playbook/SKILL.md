---
name: orchestrator-playbook
description: >-
  Use this skill when orchestrating multi-step, parallel, or token-intensive tasks.
  Provides ready-to-use patterns for delegating to specialized subagents, running
  cost-optimized Python workflows (`run_workflow`), and coordinating swarms.
---

# Orchestrator Playbook (Token-Efficient Delegation)

Use these patterns to maximize production quality while keeping the main orchestrator's context window lean.

## Pattern 0: Agentless Fast-Path (Anti-Coordination-Tax)
When a task is localized to **1–3 known files** or a clear single-module bug, avoid spawning multi-agent coordination loops:
1. **Localize**: Jump directly to exact symbols/line ranges with `rg`/`Select-String` and targeted `read_file`.
2. **Minimal Patch**: Apply the smallest clean edit respecting existing contracts.
3. **Verify**: Run the targeted reproduction test or typecheck immediately.

## Pattern 1: Zero-Noise Codebase Discovery
Instead of reading 10+ files in the main conversation, delegate to `context-mapper`:
```text
invoke_subagent(
  TypeName="context-mapper",
  Role="Architecture Mapper",
  Prompt="Map how authentication and session middleware work in this repo. Return key file:line ranges, interfaces, and data flow in under 350 words."
)
```

## Pattern 2: Parallel Fan-Out / Fan-In with `run_workflow`
When auditing, migrating, or analyzing many files, use `run_workflow` with `model="flash"` for the parallel workers and strict JSON schemas so only compact results enter your context:

```python
phase("1. Map Targets")
targets = await agent(
    "List all API route files under src/. Return paths only.",
    schema={"type": "array", "items": {"type": "string"}},
    type_name="context-mapper",
    model="flash",
    role="Route Finder"
)

phase("2. Parallel Security & Quality Audit")
reports = await parallel(targets, lambda path: agent(
    f"Audit {path} for input validation, auth checks, and error handling.",
    schema={
        "type": "object",
        "properties": {
            "file": {"type": "string"},
            "status": {"type": "string", "enum": ["OK", "ISSUES_FOUND"]},
            "findings": {"type": "array", "items": {"type": "string"}}
        },
        "required": ["file", "status", "findings"]
    },
    type_name="security-auditor",
    model="flash",
    role=f"Audit {path}"
))

for r in reports:
    if r["status"] != "OK":
        log(f"{r['file']}: {r['findings']}")
```

## Pattern 3: Implement -> Test -> Independent Review Pipeline
For high-assurance feature delivery:
1. **Plan & Specify**: Orchestrator designs the exact interface and file plan.
2. **Implement (`code-implementer`)**: Implements the change in `Workspace="inherit"` (or `Workspace="share"` when running multiple implementers in parallel).
3. **Test (`test-engineer`)**: Adds unit/edge-case tests and verifies the suite passes.
4. **Verify (`code-reviewer`)**: Audits `git diff` independently and returns `APPROVED` or `CHANGES_REQUESTED`.

## Pattern 4: Design-First & Data-First Pipelines
- **UI / Dashboards / Decks**: `design-architect` (Design Blueprint) -> `code-implementer` -> `browser` + `code-reviewer`.
- **Schemas / Migrations / Seeds**: `data-architect` (zero-downtime Data Architecture Blueprint) -> `code-implementer` -> `test-engineer` + `security-auditor`.

## Pattern 5: Reflexion & Compaction Handoff
Before running `/compact` or switching models after a failed attempt, preserve a compact state block so requirements and eliminated hypotheses are never lost to context rot:
- **Goal & Constraints**: active acceptance criteria (1–3 bullets).
- **Reflexion Log**: `Hypothesis -> Evidence -> Eliminated` for failed attempts (never repeat a disproved fix).
- **Next Action**: exact file, symbol, and verification command to run next.

## Pattern 6: Cross-Session Workspace Handoff (`.agents/HANDOFF.md`)
For multi-session projects, maintain an on-demand `.agents/HANDOFF.md` in the workspace root (zero always-on token cost until read) before ending a long session:
- **Current Goal & Scope**: active milestone and non-negotiable constraints.
- **Decisions Made**: architectural/API choices already locked in (with file paths).
- **Eliminated Hypotheses**: failed approaches so the next session never repeats them.
- **Next Action**: exact file, symbol, and verification command to resume from.
