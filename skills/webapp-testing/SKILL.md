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

1. **Server Startup, Loopback & Teardown**
   - Bind local dev/preview servers strictly to `127.0.0.1`, poll the port until ready (avoid blind fixed sleeps), and **always tear down** the background server process after checks finish (on Windows, ensure child processes are stopped cleanly).

2. **Browser Subagent / E2E Inspection**
   - Delegate live UI interaction and visual verification to the `browser` subagent (or run Playwright tests if the repository includes an E2E suite).
   - Define a clear completion condition and list the exact user flows to exercise; never expose production URLs or real user credentials in test scripts or logs.

3. **Critical Checks on Every Flow**
   - **Zero uncaught console/page errors**: Inspect browser console logs and failed network requests (`4xx`/`5xx`).
   - **Interactive journey & auth boundaries**: Test real form submissions, navigation transitions, state persistence, error handling, and unauthorized/unauthenticated boundary paths.
   - **Visual & layout sanity (Desktop + Mobile)**: Confirm no overlapping text, broken images, horizontal overflow, or cut-off buttons on both desktop (`>=1280px`) and mobile (`~375px`) viewports.
