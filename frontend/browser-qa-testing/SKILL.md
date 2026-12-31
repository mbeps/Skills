---
name: browser-qa-testing
description: Use when verifying a web application interactively in a live browser, testing user flows, forms, state persistence, console or network health, or responsive layouts before sign-off
---

# Interactive Browser QA Testing

## Overview

Interactive browser QA verifies that a web application works for real users by executing end-to-end journeys in a live browser—clicking, typing, submitting, filtering, navigating, and reloading—while monitoring console and network health.

**Core principle:** Loading a page without interacting with it proves nothing. Every critical path must be exercised through real UI interactions and verified across state transitions and reloads.

## When to Use

- Verifying new features, bug fixes, or refactors in a running web app
- Testing multi-step user flows (auth, forms, CRUD, modals, filters, navigation)
- Checking for runtime console errors, failed API requests, or layout regressions
- Performing exploratory QA before release or handoff

**When NOT to Use:**
- Pure unit/integration logic without a UI (use Vitest/Jest)
- Static API contract checks (use curl or API tests)
- Automated CI regression suites (use Playwright/Cypress test scripts)

## Core QA Workflow

1. **Prepare the Environment**
   - Confirm that the browser URL serves the intended app before reusing it. If a shared tab points to a stale port, check the running service before starting another instance. Ensure the app server and required backing services (DB, storage, queues) are running. If containers stopped after a restart, inspect exited containers (e.g. `ps -a`) and restart them before launching the app.
   - Sign in with dedicated test credentials if authentication is required.
   - Choose the browser tooling by task needs and user preference: a shared interactive browser supports inspection; Playwright-controlled Chromium can provide isolated contexts, download capture, and network/console listeners. Headless browser interaction is still browser testing. Identify the tool and headed/headless mode in the report; neither tool is automatically more realistic.

2. **Map Journeys by Risk**
   - Prioritize changed areas, core happy paths, destructive actions, and boundary inputs.
   - Map each requested check to a fixture and an observable pass signal. Use existing records for read-only checks; use disposable records for edits and deletion. Confirm fixtures actually expose the state or control under test before counting coverage. To verify a hidden action, first locate the eligible record, open its menu, and use an unrestricted record as a positive control. A missing result does not verify that its action is hidden.
   - See [test-planning-and-heuristics.md](references/test-planning-and-heuristics.md) for journey selection and edge-case heuristics.

3. **Execute Interactively**
   - Drive the UI like a user: fill forms, toggle switches, open/close modals, switch tabs, search/filter, and paginate.
   - Test **state persistence**: reload the page (`F5`) after mutations to confirm changes survive in the backend/storage. Wait for save confirmation, reload, reopen the relevant section, and wait for hydration. Assert the saved value or control state rather than a count or label that can change as data loads. After client-side navigation, wait for the destination URL and a view-specific control before reloading.
   - Test **negative paths**: submit empty/invalid inputs, cancel dialogs, and verify clear error feedback.
   - For URL-backed filters, check both settled changes and rapid consecutive scope/search changes; verify the final URL, selected control, matching and nonmatching results, and reload.
   - For staged changes, distinguish immediate UI feedback from an explicit save. Check both saved persistence and, when in scope, navigation away without saving. For filters, use a matching and nonmatching fixture for each category.

4. **Inspect Health Signals**
   - For downloads, arm the download listener before clicking, then verify completion, filename, and file contents. If automation cannot capture the download, report which signals were observed; a toast or download link alone does not prove completion.
   - For import previews, test malformed files and parseable files with an invalid schema separately. Use the actual export to verify the valid preview; submit only if testing the import itself.
   - Check browser console for uncaught exceptions, React hydration mismatches, or warnings.
   - Check network requests for unexpected `4xx`/`5xx` responses or broken assets. For route guards, hard-navigate and capture the main document status separately from the rendered fallback.
   - Check layout at desktop and narrower viewports for horizontal overflow, clipped text, or overlapping controls. Compare each control’s full bounds with the viewport and any clipping container; a successful click at its visible center does not prove it fits.
   - See [browser-inspection-checklist.md](references/browser-inspection-checklist.md) for detailed checks.

5. **Report with Evidence**
   - Retain reviewable, sanitized evidence for defects and requested checks: screenshots, minimal network/console excerpts, or assertions and safe output excerpts as appropriate. Capture it before deleting fixtures or downloads; never retain credentials, tokens, or sensitive exports. If evidence cannot be retained, say so and explain what was observed.
   - Record the tested URL, browser/tool and mode, build identifier where available, and checkout revision separately. Do not claim the running build matches the checkout unless verified. Distinguish actual interaction and observed transitions from source inspection and inference.
   - Separate **verified passes**, **defects**, **minor observations**, and **unverified cases**. For background operations, verify the terminal state in both the initiating view and the job dashboard; label live updates and reload-only checks separately.
   - After cancelling a paused operation, check that work did not execute and compare the terminal labels in the initiating view, nested trace, and job dashboard after reload. When deleting an open record, verify both removal and where the initiating tab lands.
   - For transient behavior, capture evidence while the operation is still active, after it settles, and after reload if persistence is in scope. A final snapshot cannot verify an earlier transition. Mark individual unverified checks and state what prevented verification.
   - Restore any toggled test data back to its original state, and stop any temporary background app server started for QA when finished.
   - See [qa-reporting-template.md](references/qa-reporting-template.md) for the report structure.

## Quick Reference

| Check | What to Do | Pass Signal |
|---|---|---|
| **Auth & Session** | Sign in, reload, navigate protected routes | Session persists; no unexpected 401/307 |
| **Forms & CRUD** | Create, edit, validate invalid input, delete | Validation errors shown; valid changes persist after reload |
| **Lists & Filters** | Search, filter, sort, paginate, toggle checkboxes | Counts and rows update accurately without lag/errors |
| **Navigation** | Click links, tabs, breadcrumbs, back/forward | URLs resolve (no 404s); active state matches route |
| **Console & Network** | Inspect devtools console & network tab | 0 uncaught errors; 0 unexpected 4xx/5xx responses |
| **Layout & A11y** | Resize viewport, tab through controls, close dialogs with `Escape` | No horizontal overflow or clipped table `Actions` columns; active tab has `tabindex="0"` on initial load (not only after arrow keys); focus-restored tooltips do not overlap adjacent buttons |

## Common Mistakes

- **"Page loaded = works":** Only checking HTTP 200 without clicking buttons, submitting forms, or testing filters.
- **Skipping reload checks:** Assuming optimistic UI updates persisted without refreshing the page.
- **Ignoring console/network noise:** Missing silent `404` prefetches, `500` background calls, or hydration warnings.
- **Leaving dirty state:** Toggling settings or creating test records without restoring or noting them.
