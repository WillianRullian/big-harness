---
name: llm-eval-and-rag
description: >-
  Use this skill when building LLM applications, prompt pipelines, RAG (Retrieval-Augmented
  Generation) systems, structured outputs, or automated evaluation harnesses (evals) for AI models.
---

# LLM Evaluation & RAG Architecture

Build reliable, measurable LLM pipelines by combining structured prompting, grounded retrieval, and deterministic evaluation harnesses.

## 1. Structured Prompting & Output Contracts
- **Schema-first outputs**: Enforce strict JSON schemas (Pydantic / Zod / JSON Schema) for classification, extraction, and tool routing.
- **Explicit rubric & constraints**: Specify role, input delimiters, step-by-step reasoning requirements, and explicit fallback behavior when information is missing ("If the context does not contain the answer, state that explicitly rather than guessing").

## 2. Production RAG Pipeline Design
- **Structure-aware chunking**: Split documents by semantic boundaries (markdown headers, AST nodes, sections) with metadata preservation (source URI, timestamp, section path) rather than arbitrary character slicing.
- **Hybrid retrieval + Reranking**: Combine lexical search (BM25 / full-text) for exact identifiers/acronyms with dense vector search for semantic similarity, followed by cross-encoder reranking.
- **Zero-Trust Retrieval & ACLs**: Enforce tenant/user ACL metadata filters *before* vector/BM25 retrieval, scrub PII from indexed chunks, and wrap retrieved chunks in explicit untrusted-data delimiters so indirect prompt injections cannot override system rules.
- **Grounded citations**: Require the model to cite chunk IDs or source links for every factual claim.

## 3. Evaluation Harness (Evals-Driven Development)
1. **Golden Dataset & Offline Fixtures**: Curate a versioned dataset of representative inputs, edge cases, adversarial/injection prompts, and frozen local mock/cached responses so CI unit evals run deterministically offline with zero paid API dependency.
2. **Deterministic Assertions First**: Check schema validity, latency, token cost, required keywords, citation presence, and tool-call accuracy with code assertions.
3. **LLM-as-a-Judge (Pairwise / Rubric)**: For open-ended quality, use a rubric-based judge that scores specific criteria (faithfulness to context, completeness, tone) with chain-of-thought explanation before emitting a binary or 1-5 score.
4. **Regression Tracking**: Compare eval scores across prompt, model, or retrieval parameter changes before deploying to production.
