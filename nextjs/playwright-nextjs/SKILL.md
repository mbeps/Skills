---
name: playwright-nextjs
description: Use when setting up, writing, debugging, or running Playwright (@playwright/test) end-to-end tests in a Next.js App Router TypeScript project, especially alongside Vitest, auth/RBAC flows, SSE streaming, background jobs, mock LLM/MCP servers, or CI traces.
---

# Playwright E2E Testing for Next.js (App Router)

Lean, deterministic `@playwright/test` suites for the seams unit tests mock out: real browser rendering, Next.js App Router SSR/routing, PostgreSQL constraints, file storage, background jobs, SSE streaming, and multi-account access control.

**Core principle:** Keep validation bounds, math, and edge matrices in Vitest. Use Playwright for critical-path journeys, reload persistence, and real transport/infra boundaries.

## When to Use

- Adding or configuring `@playwright/test` alongside Vitest in a Next.js App Router repo
- Testing authenticated flows, multi-actor RBAC/sharing, or `F5` reload persistence
- Exercising SSE streaming (stop, reconnect, upstream 500), background jobs, or HTTP status codes behind `loading.tsx`
- Building local HTTP mock servers for OpenAI-compatible LLMs, embeddings, or Streamable HTTP MCP connectors
- Debugging flaky Playwright specs, stale `.next` builds, auth 429s, focus traps, or CI trace artifacts

**Do NOT use for:**
- Pure unit/component logic or validation matrices (use `writing-nextjs-vitest-tests`)
- Ad-hoc one-off browser QA probes (use `browser-qa-testing` or `playwright-skill`)

## Reference Guides

Load only the reference file matching your task:

| Task | Reference File |
| --- | --- |
| `playwright.config.ts`, multi-`webServer`, `.env.e2e`, Vitest/TS/lint/dead-code isolation | [setup-and-config.md](setup-and-config.md) |
| `storageState` setup projects vs. disposable DB-seeded multi-actor fixtures & API sign-in | [fixtures-and-auth.md](fixtures-and-auth.md) |
| Scriptable `node:http` mock LLM/SSE/embedding & MCP servers, async jobs, Node 22+ abort safety | [mock-servers-and-async.md](mock-servers-and-async.md) |
| HTTP 404/400 checks, `expect.poll`/`toPass`, uploads/downloads, editors, RBAC, responsive focus | [specs-and-assertions.md](specs-and-assertions.md) |
| GitHub Actions workflow, Trace Viewer, troubleshooting table, verification checklist | [ci-and-debugging.md](ci-and-debugging.md) |

## Quick Rules

1. **Test production builds (`next build && next start`)** for deterministic timing and SSR parity — never rebuild `.next` while a server is running.
2. **Isolate toolchains**: exclude `e2e/**` and `playwright.config.ts` from Vitest and root `tsconfig.json`; add `e2e/tsconfig.json` for strict editor checks.
3. **Authenticate via API (`context.request.post`) or `storageState`**, not repeated UI logins per test.
4. **Verify side effects, not UI text alone**: assert exact HTTP status codes (`response?.status()`), backend/mock request logs, call counters, and state after `page.reload()`.
5. **Use web-first assertions**: `expect(locator)`, `expect.poll()`, and `expect(async () => ...).toPass()` — never `page.waitForTimeout()`.
6. **Keep helpers flat**: extend Playwright's `test` fixture; skip Page Object Model hierarchies until a selector repeats across 4+ specs.

## Common Mistakes

| Mistake | Fix |
| --- | --- |
| Asserting "Not Found" text only | Next.js `loading.tsx` streaming can return HTTP 200; assert `response?.status() === 404` |
| Using `req.on("close")` in Node 22+ mock SSE servers | Fires early after request body ends; use `response.once("close", ...)` + `response.destroyed` |
| Letting Vitest collect `e2e/*.spec.ts` | Add `"**/e2e/**"` and `"playwright.config.ts"` to `vitest.config.ts` `test.exclude` |
| Trusting streamed prose for tool/delegation tests | Assert on mock server `/__e2e/requests` or `/__e2e/counters` |
| Hitting app rate limits during rapid suites | Pass raised E2E env limits (e.g., `RATE_LIMIT_CHAT_RPM=200`) in `webServer.env` |
| Using `scripts/` for committed E2E fixtures | Check `.gitignore` first; keep all committed specs and fixtures under `e2e/` |

## Official Documentation

- [Next.js: Testing with Playwright](https://nextjs.org/docs/app/guides/testing/playwright)
- [Playwright: Configuration & `webServer`](https://playwright.dev/docs/test-webserver)
- [Playwright: Authentication (`storageState`)](https://playwright.dev/docs/auth)
- [Playwright: Fixtures](https://playwright.dev/docs/test-fixtures)
- [Playwright: Assertions & Polling](https://playwright.dev/docs/test-assertions)
- [Playwright: Timeouts](https://playwright.dev/docs/test-timeouts)
- [Playwright: Trace Viewer](https://playwright.dev/docs/trace-viewer)
