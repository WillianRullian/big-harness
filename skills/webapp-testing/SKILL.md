---
name: webapp-testing
description: >-
  Use this skill when testing, previewing, or verifying a live web application, local
  dev server, or UI workflow. Guides end-to-end validation of DOM states, console/network
  errors, and user journeys.
---

# Web Application End-to-End Testing

Verify web applications through real browser execution rather than assuming UI code works from static inspection.

## Verification Workflow

1. **Server Startup & Readiness**
   - Ensure the local dev or preview server is running and listening on its target port before launching browser checks.

2. **Browser Subagent / E2E Inspection**
   - Delegate live UI interaction and visual verification to the `browser` subagent (or run Playwright tests if the repository includes an E2E suite).
   - Define a clear completion condition and list the exact user flows to exercise.

3. **Critical Checks on Every Flow**
   - **Zero uncaught console/page errors**: Inspect browser console logs and failed network requests (`4xx`/`5xx`).
   - **Interactive journey validation**: Test real form submissions, navigation transitions, state persistence, and error handling.
   - **Visual & layout sanity**: Confirm no overlapping text, broken images, or cut-off buttons across target viewport sizes.
