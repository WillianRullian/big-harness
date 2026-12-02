---
name: code-simplifier
description: >-
  Use this skill after implementing a feature or when asked to clean up, refactor,
  or review code for maintainability. Reduces cyclomatic complexity, removes dead code,
  and sharpens readability without altering external behavior.
---

# Code Simplifier

Refine newly written or complex code so it is clear, idiomatic, and easy to maintain while preserving 100% of its observable behavior.

## Simplification Passes

1. **Flatten Control Flow**
   - Replace deeply nested `if/else` pyramids with early returns and guard clauses.
   - Extract complex boolean conditions into well-named predicate variables or helper functions.

2. **Eliminate Redundancy & Dead Code**
   - Remove unused imports, unreachable branches, commented-out blocks, and redundant type conversions.
   - Consolidate duplicated logic only when the duplication represents the exact same domain concept (prefer clear code over wrong abstractions).

3. **Sharpen Naming & Types**
   - Rename vague identifiers (`data`, `res`, `temp`, `handleThing`) to express domain intent (`activeSubscriptions`, `parsedTelemetryPacket`).
   - Replace loose `any` / untyped dicts with explicit interfaces, dataclasses, or typed schemas at module boundaries.

4. **Preserve Behavior Strictly**
   - Never mix behavioral changes with simplification refactors.
   - Run existing tests before and after simplification to confirm identical behavior.
