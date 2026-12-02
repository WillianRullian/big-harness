---
name: doc-coauthoring
description: >-
  Use this skill when drafting or refining structured technical documents such as PRDs,
  RFCs, Architecture Decision Records (ADRs), design docs, technical proposals, or
  postmortems collaboratively with the user.
---

# Structured Document Co-Authoring

Avoid generating monolithic walls of generic text on the first pass. Co-author high-stakes technical documents in three structured stages.

## Stage 1: Context Gathering
Before drafting prose, close the context gap quickly:
1. Clarify the **document type** (RFC, ADR, PRD, Spec, Proposal) and **decision/outcome** it must drive.
2. Identify the **target audience** (engineers, reviewers, stakeholders) and what they already know vs. what they will challenge.
3. Gather existing evidence from the workspace (codebase constraints, metrics, prior docs) rather than inventing assumptions.
4. Propose a concise **section outline** and confirm alignment before writing.

## Stage 2: Iterative Section-by-Section Drafting
Build the document one section at a time (or in logical clusters for shorter docs):
1. Surface concrete **options and trade-offs** (e.g., 2–4 viable architectural approaches with pros/cons) rather than hiding design choices.
2. Write crisp, scannable prose: lead each section with the conclusion/decision, use tables for comparisons, and state explicit **Non-Goals**, **Risks**, and **Open Questions**.
3. Keep facts grounded in verified workspace files, benchmarks, or explicit user input; flag any unverified assumption as `[TBD]`.

## Stage 3: Reader Stress-Test ("Fresh Eyes" Review)
Before declaring the document ready:
1. Re-read the full draft as a **skeptical reviewer with zero prior chat context**.
2. Check for:
   - Undefined acronyms, hidden dependencies, or hand-waved failure modes.
   - Contradictions between sections (e.g., scope vs. timeline/metrics).
   - Missing operational details (rollout, rollback, observability, security).
3. Present concrete gaps or tightening edits and apply approved refinements.
