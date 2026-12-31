# CI Integration, Debugging, and Verification

## GitHub Actions Workflow

If your repo's PR workflow lacks backing services (Postgres, Qdrant, S3, background workers), run E2E in a dedicated manual/nightly `.github/workflows/e2e.yml` first before gating every PR.

```yaml
name: E2E Tests

on:
  workflow_dispatch:
  schedule:
    - cron: "0 4 * * *"

jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - name: Install dependencies
        run: pnpm install --frozen-lockfile

      - name: Install Chromium browser
        run: pnpm exec playwright install --with-deps chromium

      - name: Build production bundle
        run: pnpm run build

      - name: Run Playwright E2E
        run: pnpm run test:e2e
        env:
          CI: "true"

      - name: Upload Playwright report & traces
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-report
          path: |
            test-results/
            playwright-report/
          retention-days: 7
```

Add `services:` containers (or compose startup) before `Run Playwright E2E` when running against real Postgres, vector DB, or object storage.

## Inspecting Reports and Traces

```bash
# Run a single spec
pnpm exec playwright test e2e/specs/02-chat-streaming-lifecycle.spec.ts

# Interactive UI mode or headed browser
pnpm run test:e2e:ui
pnpm run test:e2e:headed

# Open the HTML report
pnpm run test:e2e:report

# Open a specific failure trace archive (also works via https://trace.playwright.dev)
pnpm exec playwright show-trace test-results/<spec-dir>/trace.zip
```

## Troubleshooting Common Next.js E2E Failures

| Symptom | Likely Cause | Fix |
| --- | --- | --- |
| Tests hit old UI/routes after code changes | Stale `.next` build or reused server | Stop running server, run `pnpm run build`, re-run `pnpm run test:e2e` |
| `webServer` env vars ignored locally | `reuseExistingServer: true` attached to manually started server | Stop the manual server so Playwright spawns it with `webServer.env` |
| `429 Too Many Requests` on sign-in or chat | App rate limiter tripped by sequential specs | Raise `RATE_LIMIT_*` in `webServer.env`; retry `429` in API sign-in helper |
| `403` / CSRF failure on `context.request.post` | Missing `Origin` header | Pass `headers: { origin: baseURL ?? "" }` |
| Background job never executes | Runner callback URL points to a different port | Run Next.js on the exact port configured in the dev runner (usually `:3000`) |
| Loopback MCP URL rejected | SSRF guard blocks `127.0.0.1` | Set explicit test opt-in (e.g., `ALLOW_PRIVATE_NETWORK_MCP=true`) in `webServer.env` |
| Breadcrumb/route test fails on seeded entity | Non-UUID seed ID fails UUID regex | Generate seeded IDs with `crypto.randomUUID()` |
| Stream stop test hangs or sends late chunk | Mock server listened to `req.on("close")` | Switch to `response.once("close", ...)` and check `response.destroyed` |
| `page.goto()` fails with `EADDRINUSE` or hangs | Stray mock server or app still bound to `:3000` / `:4000` / `:4001` | Check `ss -tlnp \| grep -E ':(3000\|4000\|4001)\b'` and stop stale PIDs |
| False HTTP `200` on missing entity route | Next.js `loading.tsx` started streaming before `notFound()` | Assert `response?.status() === 404` and enforce 404 in middleware/proxy |

## Verification Checklist

Run after adding or modifying Playwright config, fixtures, or specs:

```bash
# 1. Static checks & Vitest isolation
pnpm run typecheck
pnpm exec tsc --noEmit -p e2e/tsconfig.json
pnpm run lint
! pnpm exec vitest list | grep -q "e2e/"

# 2. Discover specs without launching browsers or servers
pnpm exec playwright test --list

# 3. Run the suite against a fresh production build
pnpm run build
pnpm run test:e2e

# 4. Confirm zero leaked disposable users or stray mock ports
ss -tlnp | grep -E ':(4000|4001)\b' || true
```

## References

- [Playwright: Continuous Integration](https://playwright.dev/docs/ci-intro)
- [Playwright: Trace Viewer](https://playwright.dev/docs/trace-viewer)
- [Playwright: HTML Reporter](https://playwright.dev/docs/test-reporters#html-reporter)
- [Playwright: Test Timeouts](https://playwright.dev/docs/test-timeouts)
