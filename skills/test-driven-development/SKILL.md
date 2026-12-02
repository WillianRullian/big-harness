---
name: test-driven-development
description: >-
  Use this skill when implementing new features, adding business logic, fixing bugs,
  or refactoring modules. Enforces the strict Red-Green-Refactor TDD cycle so every
  behavior is specified and verified by automated tests.
---

# Test-Driven Development (Red-Green-Refactor)

Follow the strict **Red -> Green -> Refactor** loop for every behavioral change.

## 1. RED — Write a Failing Test First
- Define the desired behavior, inputs, outputs, and edge cases in a focused automated test before writing implementation code.
- Run the test runner and **confirm the test fails for the expected reason** (e.g., assertion failure or missing symbol, not a syntax or environment configuration error).

## 2. GREEN — Write the Minimal Code to Pass
- Implement only the simplest production code required to make the failing test pass.
- Do not add speculative features, premature abstractions, or untested branches during the Green step.
- Run the test runner and confirm the new test (and all existing tests) pass.

## 3. REFACTOR — Clean Up While Staying Green
- With tests passing as a safety net, improve naming, extract duplicated logic, tighten types, and simplify control flow.
- Re-run the test suite after each refactoring step to guarantee behavior remains unchanged.

## Test Quality Guidelines
- **Test behavior, not implementation details**: Assert on public interfaces, outputs, and observable side effects rather than internal private state.
- **Cover critical edges**: Empty inputs, boundary values, null/undefined handling, error/timeout paths, and permission denials.
- **Keep tests fast and deterministic**: Avoid arbitrary sleeps (`sleep`), real external network calls in unit tests, or order-dependent shared state.
