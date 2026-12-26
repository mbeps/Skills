# QA Reporting Template

Use this structure when reporting interactive browser QA results:

```markdown
## QA Summary
- **Target:** <URL / environment>
- **Result:** <PASS | PASS WITH OBSERVATIONS | FAIL>

## Verified Journeys
- **<Area / Route>:** <What was interacted with and verified (e.g., toggled X, filtered Y, reloaded and confirmed persistence).>

## Defects Found (if any)
- **[Severity: High/Medium/Low] <Short Title>**
  - **Route:** `<path>`
  - **Steps to Reproduce:** 1. ... 2. ...
  - **Expected:** ...
  - **Actual:** ...
  - **Evidence:** <Console error / HTTP status / visual observation>

## Minor Observations (if any)
- <Non-blocking UX, truncation, or performance notes>
```
