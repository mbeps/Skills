---
name: writing-nextjs-vitest-tests
description: Use when writing Next.js Vitest tests; mocking Next.js runtime modules, Convex api Proxy, Prisma ORM, server actions, Zustand stores, SDKs (S3, Postmark), Inngest v4 durable functions, Polar.sh billing, AI SDK model providers, encrypted credentials, tRPC routers via createCaller, Jotai atoms, Prisma call-shape assertions; rendering components with @testing-library/react (DOM assertions, event firing, TestWrapper, modal isolation); fake timers + act(), vi.mocked() re-mocking, provider/sonner/logtape/env mocks, dual-format factories, coverage thresholds, co-located tests, ESLint config; or diagnosing import crashes, hoisting errors, jsdom flakiness (ResizeObserver, scrollIntoView).
---

# Writing Next.js Vitest Tests

## Overview

Unit and integration tests for Next.js run under Vitest with jsdom and Testing Library. The hard part is never the assertion — it is mocking the module graph (env, DB, auth, Next.js runtime) so the unit under test imports at all.

## When to Use

- Writing tests for server actions, hooks, Zod schemas, Zustand stores, or lib utilities
- Mocking Drizzle queries, Convex api Proxy, better-auth sessions, global fetch, or class-constructor SDKs (S3, Postmark)
- Diagnosing import-time crashes, hoisting errors, or jsdom flakiness in existing tests

**Not for:** end-to-end browser flows (use Playwright) or visual snapshot testing.

## Skill Map

| File | Covers |
|---|---|
| `configuration.md` | Scripts, vitest.config.ts, setup file, jsdom gotchas (ResizeObserver, scrollIntoView), tsconfig/linter/IDE exclusions |
| `mocking-patterns.md` | Hoisting, chainable DB mock, Next.js modules, SDKs, fetch/SSE, Convex api Proxy |
| `testing-layers.md` | What to test per layer: schemas (Zod v4 defaults), actions, hooks (ref memoization, lifecycle isolation), stores, utils, coverage |
| `component-testing.md` | Rendering components, DOM assertions (SVG, focus guards), event firing, modal isolation, compound subcomponents, TestWrapper |
| `advanced-mocks.md` | Fake timers + act() (async microtask flush), Zustand getState(), vi.mocked() re-mocking, provider/sonner/logtape/env mocks, dual-format factories, coverage thresholds, finding gaps in coverage-final.json, unreachable-branch proofs, hook isolation & unmount(), V8 multi-tick binary expressions, co-located tests, ESLint & Biome ignore, tsconfig & IDE diagnostics |
| `inngest-testing.md` | Inngest v4 durable functions — stepMock.run sync collapse, publishMock realtime status, executor test template, channel mocking |
| `polar-billing-testing.md` | Polar.sh subscription gating — premiumProcedure bypass, dynamic import/env stubbing, checkout/portal flows |
| `ai-sdk-testing.md` | Vercel AI SDK — generateText mocking, provider factories (OpenAI/Anthropic/Gemini/OpenRouter), credential decryption at execution time |
| `prisma-mock-completeness.md` | Prisma mock coverage matrix, tRPC createCaller router tests, ownership scoping assertions, pagination branch coverage |

## The Golden Rules

1. **Mock env, db and auth before the unit under test is imported** — vi.mock hoisting makes this work even written after imports; transitive import-time crashes are the top failure mode. *(Why: env.ts throws, drizzle connects, auth reads cookies — all at import time.)*
2. **Use vi.hoisted for every variable shared between mocks and assertions** — factories run before outer consts exist. *(Why: "cannot access before initialization".)*
3. **Mock any Next.js runtime module the unit's import graph touches: next/navigation, next/headers, next/cache** — they throw outside a request context, unless a higher-level mock (e.g. `@/lib/auth/require-session`) already cuts the graph before those modules load. *(Why: jsdom has no request scope.)*
4. **Model chainable query builders as self-returning mocks and re-link them in beforeEach** — intermediate methods must return the builder; reset wipes those defaults. *(Why: chains break silently on first await.)*
5. **Pick the correct cleanup per test** — clearAllMocks keeps impls, resetAllMocks wipes impls, restoreAllMocks restores spies. *(Why: the wrong one leaks state or wipes needed behaviour.)*
6. **Assert behaviour where possible; for server actions assert the db call args with expect.objectContaining** — the args are the observable contract. *(Why: different queries can return identical shapes.)*
7. **Every non-trivial unit leaves one test that fails if the logic breaks** — a suite that always passes proves nothing. *(Why: that is the point of the file.)*
8. **Achieve 100% full test coverage across lines, statements, functions, and branches** — unexercised branches hide runtime regressions and unhandled edge cases. *(Why: full branch coverage guarantees every fallback, error path, and optional branch is validated.)*
9. **Assert Server Action outcomes against typed Result objects (`{ ok: true, value }` or `{ ok: false, error }`), never `rejects.toThrow()`** — Server Actions wrapped with `defineAction` convert all expected and unexpected exceptions into Result failures at the RPC boundary. *(Why: production Next.js masks thrown errors with generic digests, so actions return Results.)*
10. **Always export `unstable_rethrow: vi.fn()` in `next/navigation` mocks** — Boundary wrappers call `unstable_rethrow(error)` first in catch blocks to preserve framework navigation; omitting it causes `TypeError: unstable_rethrow is not a function`.
11. **Mock Server Actions with `Result` return values in component, hook, and store tests** — Return `{ ok: true, value }` or `{ ok: false, error }`. Because `tsconfig.json` excludes `__tests__`, returning raw values or rejecting promises silently breaks tests at runtime without compiler warnings.

## Common Mistakes

| Rationalization | Reality |
|---|---|
| "It is just a const, the factory can use it" | The factory is hoisted above the const — wrap it in vi.hoisted |
| "The action never calls next/headers directly" | Transitive imports do; mock every runtime module anyway |
| "It passes locally, env vars are set" | CI lacks env vars — the env mock is the safety net |
| "clearAllMocks is enough cleanup" | Spies stay active; restoreAllMocks for vi.spyOn |
| "The returned row is enough to assert" | Same shape can come from the wrong query — assert args |
| "Happy path plus one error is fine" | 80% branch coverage needs both sides of every guard |
| "Convex api references match by identity in mocks" | Convex `api` creates a new Proxy on every access — mock `@/convex/_generated/api` with literal constants |
| "SVG element classes can be tested via .className" | jsdom returns `SVGAnimatedString` — use `toHaveClass()` or `getAttribute('class')` |
| "Next.js build should type-check all test files" | Tests are transformed by Vitest; exclude `__tests__` in `tsconfig.json` so test mock types don't break `next build` |
| "vite-tsconfig-paths will always resolve @ aliases" | When tests are excluded in tsconfig.json, vite-tsconfig-paths ignores them — always configure resolve.alias in vitest.config.ts |
| "Closing a Headless UI modal can be tested by synchronous rerender" | Headless UI Transition exit animations keep elements in jsdom DOM; test closed state on separate initial mount or wait for animation |
| "Vitest suite failed to run with parse error, it's a test runner bug" | Vite/OXC transforms tests before execution and fails fast on duplicate import/export identifiers, unclosed braces, or nested it() blocks — crashing suites before tests are collected |
| "A single chainable DB mock can handle both db.update() and db.select() in the same action" | Sharing a single where mock desynchronizes queue slots; update queries consume where slots intended for subsequent select queries. Decouple db.update with its own mockUpdateWhere chain |
| "A chainable Drizzle update where clause can resolve rows directly" | When an action calls `db.update().set().where().returning()`, `where()` must return the chainable builder so `.returning()` exists on the chain |
| "mockResolvedValueOnce on a where() mock works for multiple queries" | It permanently replaces the chainable impl for subsequent calls (returns a bare Promise → `.orderBy` breaks). Use queue-based `mockImplementation` or `mockImplementationOnce` with fresh links in `beforeEach` after `vi.resetAllMocks()` |
| "clearAllMocks is enough cleanup" | Spies stay active; restoreAllMocks for vi.spyOn. Also: clearAllMocks KEEPS queued mockResolvedValueOnce implementations — an unused queued stub leaks into the next test |
| "Inngest step.run can always return undefined by default" | When downstream workflow logic expects step results, `step.run` must execute the callback or resolve step output |
| "Testing Error instances is sufficient for error helpers" | Error normalizers and catch blocks accept diverse runtime shapes (`Error`, `ZodError`, strings, plain objects, status codes, `undefined`); test all branches |
| "vi.advanceTimersByTime(ms) is enough to test async intervals/watchdogs" | Synchronous timer advancement leaves microtasks queued; use await vi.advanceTimersByTimeAsync(ms) inside await act(async () => ...) when timer callbacks perform async calls or state sync |
| "80% line coverage is enough; branch edge cases can be skipped" | 100% full test coverage across lines, statements, functions, and branches is required; V8 coverage checks both sides of ?? and ?. and error type guards (err instanceof Error ? ... : String(err)) |
| "tsc failed after moving route files, my code must have a broken import" | Next.js generated route validators in `.next/types/validator.ts` point to deleted paths — delete `.next` build cache (`rm -rf .next`) |
| "The test passes so act(...) warnings in stderr can be ignored" | Radix / Base UI trigger clicks trigger async portal mounts; wrap in `await act(async () => ...)` or `await waitFor()` |
| "vi.mock('node:zlib') will let me test the builtin's error path" | Node builtins resolve outside the test module graph, so the mock applies in the test file but the source still calls the real one — the test passes and the catch never runs. `doMock`/`resetModules` won't fix it and `vi.spyOn` on the ESM namespace throws. Confirm with a call counter, then corrupt genuine input instead |
| "branches: 1000 means a stricter gate than 100%" | Threshold values are percentages (0–100). `1000` parses fine but can never be satisfied, so the gate silently never fails. Write `100` |
| "This branch is unreachable, so I'll add a v8 ignore to reach 100%" | Suppressed coverage is not coverage and hides the dead code. Prove unreachability by execution, then delete the dead code, relax the schema, or lower the threshold with a comment naming the lines |
| "A test in a multi-file coverage run that I didn't touch is flaky" | Confirm on a clean tree before blaming your change: a scoped `--coverage.include` run reports every unimported file as 0% and inflates the totals, which makes the gap list useless for prioritising |
| "renderHook instances clean up automatically between assertions" | Unmounted hooks keep active intervals/listeners in the fake timer queue, bleeding callbacks into subsequent scenarios. Capture and call `unmount()` explicitly between test phases |
| "schema.partial() strips inner .default() values" | Zod v4 preserves `.default(...)` in `.partial()`, filling defaults on `{}` and making `if (data.field !== undefined)` guards permanently true (unreachable branch in V8). Strip defaults explicitly or omit redundant checks |
| "Advancing fake timers runs all inner async stream handler promises" | Async listeners attached to event emitters dispatch microtasks. Flush microtasks via `await act(async () => { await Promise.resolve(); })` or use `advanceTimersByTimeAsync()` |
| "Server actions reject with ZodError or Error in tests" | Actions wrapped with `defineAction` return `{ ok: false, error: expect.objectContaining({ code: "..." }) }`; they never reject |
| "Mocking a server action with a raw DB row or undefined" | Components expecting a Result will read `result.ok === undefined` and fail silently. Always mock `{ ok: true, value: row }` or `{ ok: false, error: ... }` |
| "next/navigation mock only needs useRouter" | Action catch blocks call `unstable_rethrow(err)`; omitting it throws `TypeError: unstable_rethrow is not a function` |
| "TypeScript will catch broken server action mocks in tests" | `tsconfig.json` excludes `__tests__` so `next build` passes; test mock signature mismatches must be caught by search (`vi.mock("@/actions/`) and runtime execution |
| "Inngest step.run returning `{ ok: false }` will trigger a retry" | A returned Result counts as step completion; Inngest will NOT retry. Throw to trigger retries; return Result for permanent/terminal failures |
| "Static `import { env } from '@/config/env'` can be tested with `vi.stubEnv`" | Static imports evaluate `env` before `vi.stubEnv` runs. Call `vi.resetModules()` + `vi.stubEnv(...)` (and `vi.stubGlobal("window", {})` for client branches) + dynamic `await import(...)`, then unstub in `afterEach` |
| "Regex `from ['\"]@/lib/auth/auth` accurately flags server imports in `'use client'` files" | Prefix regexes false-positive on `auth-client` and `import type`. Require exact module boundaries and exclude `import type` statements |
| "`vitest run --config vitest.integration.config.ts` connects to the local DB automatically" | Without `dotenv -e .env --`, setup-file fallback `DATABASE_URL` wins and fails with `database "test" does not exist` |
| "Rendering `RootLayout` in default jsdom container is fine" | Mounting `<html>` inside `<div>` triggers invalid DOM nesting warnings — pass `{ container: document }` and call `view.unmount()` in `finally` |
| "Testing a `<Suspense>` fallback requires flaky timers" | Render a child component that throws a never-resolving `new Promise<never>(() => {})` to hold the fallback deterministically |
| "`vi.resetModules()` alone resets a `globalThis`-cached `pg.Pool`" | Module caches survive on `globalThis`; save and delete the global slot in `beforeEach` and restore it in `afterEach` |
| "Awaiting a Better Auth hook covers `context.runInBackground` errors" | Collect promises passed to `runInBackground` and `await Promise.all(pending)` before asserting async logger calls |

## Red Flags

- Import-time crash on the unit's transitive graph (env, db, auth)
- Vite/OXC transform failure aborting test suites before execution due to duplicate import/export identifiers or syntax typos
- Sharing a single chainable where spy between db.update and db.select queries
- Calling `.returning()` on a chain where `.where()` returned a plain array instead of the chainable builder
- Incomplete error normalizer tests that omit string, ZodError, or non-Error throwables
- Leaving uncovered lines, branches, functions, or statements below 100% coverage
- Calling custom hooks inside renderHook's second argument (options) instead of inside the render callback
- No vi.mock for env/db/auth although the unit touches them
- Chainable mock returning undefined mid-chain in a failing test
- Tests passing only with real env vars, a live Postgres, or network access
- Assertions on results only, never on call args, for server actions
- Threshold set above 100 (e.g. `branches: 1000`) — parses cleanly, can never fail
- Relying on `vi.mock` for a Node builtin to hit an error path, with no call-counter proof
- A `v8 ignore` / `istanbul ignore` added to make a 100% gate pass
- Trusting a subagent's coverage claim without a `git diff --stat` and a scoped coverage run
- Reading a scoped run's `coverage-final.json` as the global gap list
- Writing a test for a reported 0% file without checking a newer test file already exists — the report may predate recent work
- Omitting `unmount()` on `renderHook` instances across sequential scenarios, leaking timer callbacks
- Unreachable `!== undefined` guards created by Zod v4 `.partial()` retaining inner `.default()` values
- Asserting hook or stream state after timer ticks without flushing async microtasks in `act`
- Using `.rejects.toThrow()` on Server Actions wrapped with `defineAction`
- Mocking a Server Action with a bare value or rejected Promise instead of `{ ok: true, value }` or `{ ok: false, error }`
- Omitting `unstable_rethrow` in `vi.mock("next/navigation")` when the unit touches actions
- Assuming an Inngest step returning a Result `{ ok: false }` triggers retry attempts
- Running all server and client tests in a single `jsdom` environment, masking browser-global leaks in server modules
- Leaving `coverage.all: false`, which hides unimported runtime files from coverage gates
