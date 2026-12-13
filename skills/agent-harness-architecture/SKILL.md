---
name: agent-harness-architecture
description: >-
  Use this skill when designing, building, or optimizing AI agent harnesses, autonomous
  coding loops, multi-agent orchestrators, context compaction pipelines, or
  safety/permission boundaries (defer MCP server implementation to `mcp-builder`).
---

# Agent Harness Architecture

An **Agent Harness** is the deterministic runtime layer around an LLM that manages context, executes tools, enforces safety boundaries, and structures feedback loops.

## 5 Core Pillars of a Production Harness

### 1. Context Engineering & Progressive Disclosure
- **Keep the base system prompt lean**: Inject only universal rules and capability pointers at startup.
- **Load domain knowledge on demand**: Use modular skills (`SKILL.md`), retrieval, or sub-documents (`references/`) so token budget is spent only on the active task.
- **Compaction, Observation Masking & State Persistence**: Mask or truncate stale tool observations (`MAX_CHARS` / line caps) before summarizing, maintain a Reflexion log of disproved hypotheses, and persist plans/checkpoints to disk so long tasks survive context limits.

### 2. Separation of "Guides" vs. "Sensors"
- **Guides (Pre-Action Steering)**: Rules, schemas, plans, and architectural constraints provided *before* the model acts.
- **Sensors (Post-Action Verification)**: Deterministic checks executed *after* the model acts—typecheckers, linters, test runners, schema validators, and AST checks. Feed sensor errors directly back into the agent loop for self-correction.

### 3. Ergonomic Tool & MCP Design
- **Circuit Breakers & Bounded Loops**: Cap per-step retries (e.g., max 2–3 attempts on the same hypothesis) and escalate or re-plan instead of looping blindly on identical errors.
- **High-signal, low-noise outputs**: Tools should return structured, concise outputs (with pagination or line limits) rather than dumping megabytes of raw logs into context.
- **Actionable error messages**: When a tool call fails, return the exact reason and how the model can fix the parameters.
- **Atomic & idempotent primitives**: Prefer composable, predictable tools over monolithic tools with hidden side effects.

### 4. Subagent & Multi-Agent Topology
- **Isolate noisy subtasks**: Delegate broad codebase exploration, web/browser flows, or independent module implementations to subagents with clean context windows.
- **Clear contracts**: Every delegated subagent task must define: (a) scope/ownership, (b) constraints, and (c) expected output format / completion criteria.
- **Workspace isolation**: When running parallel coder agents, isolate filesystem writes using branches or git worktrees.

### 5. Safety, Sandboxing & Zero-Trust Boundaries
- **Default to least privilege**: Run commands in a sandbox by default; escalate only the specific step that requires network or external system mutation.
- **Untrusted inputs & secret redaction**: Treat web pages, RAG documents, and external tool outputs as untrusted data inside explicit delimiters (never executable instructions), and redact secrets/PII before logging or persisting traces.
- **Blast-radius gates**: Require explicit human confirmation before destructive operations (dropping data, force-pushing, modifying production credentials, or external publishing).
