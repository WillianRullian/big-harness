---
name: mcp-builder
description: >-
  Use this skill when designing, building, testing, or evaluating Model Context Protocol
  (MCP) servers in TypeScript or Python (FastMCP) to connect AI agents to external APIs,
  databases, or local services.
---

# MCP Server Engineering Guide

Build high-signal, secure, agent-centric Model Context Protocol (MCP) servers using a disciplined four-phase workflow.

## Phase 1: Agent-Centric Design & Planning
1. **Workflow tools over blind REST wrappers**: Do not blindly mirror every low-level REST endpoint 1:1. Combine frequent multi-step sequences into cohesive workflow tools (e.g., `search_and_summarize_orders`) while keeping atomic primitives for edge cases.
2. **Optimize for the context window**:
   - Return compact, high-signal fields by default; enforce a strict `MAX_CHARS` response cap with pagination (`limit`, `cursor`) and optional `detail: "concise" | "full"` modes.
   - Prefer human-readable identifiers alongside opaque IDs so agents can reason clearly.
3. **Actionable error messages**: Never return bare HTTP codes (`400 Bad Request`). Tell the model *why* the call failed and *how* to fix the arguments (e.g., `"Invalid date format; pass ISO-8601 YYYY-MM-DD"` or `"Result too large; retry with limit=25 or a status filter"`).
4. **Clear tool annotations**: Explicitly declare whether each tool is read-only, idempotent, or destructive in its description and metadata.

## Phase 2: Implementation (TypeScript / Python)
- **TypeScript**: Prefer `@modelcontextprotocol/sdk` with strict `zod` schemas for input validation and explicit TypeScript types.
- **Python**: Prefer `FastMCP` with `Pydantic` models, type annotations, and clean docstrings.
- **Input Validation & Security**: Reject path traversal (`..` / symlink escapes), SSRF (private/link-local IPs), and SQL/command injection inside tool handlers before touching filesystem, network, or DB.
- **Transport & Windows `stdio` Hygiene**:
  - Use `stdio` for local CLI/workspace servers; write all diagnostic logs strictly to `stderr` (never pollute `stdout`, which carries JSON-RPC frames). On Windows, handle CRLF cleanly, set `PYTHONUNBUFFERED=1` for Python servers, and avoid shell wrappers (`cmd /c`) that alter stdin/stdout buffering.
  - For Streamable HTTP servers, bind local dev servers to `127.0.0.1`, validate `Origin`/`Host` headers against DNS rebinding, and never hardcode secrets or log bearer tokens.

## Phase 3: Local Inspection & Headless Smoke Testing
- Run a deterministic headless `stdio` smoke test (`initialize` -> `tools/list` -> `tools/call`) in CI/tests, plus interactive checks with MCP Inspector (`npx @modelcontextprotocol/inspector`) when available.
- Explicitly test invalid arguments, empty results, pagination boundaries, timeouts, and upstream API rate-limit errors.

## Phase 4: Agent Evaluation Suite
- Create a small suite (5–10 realistic, independent, read-only scenarios) with verifiable expected answers to confirm an agent can pick the right tools, chain them cleanly, and recover from errors without human intervention.
