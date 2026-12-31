# Setup, Configuration, and Toolchain Isolation

## Directory Layout

Keep committed E2E code out of `scripts/` (often gitignored) and isolate it from Vitest and Next.js builds:

```text
playwright.config.ts
.env.e2e                    # Local-only E2E credentials/overrides (gitignored)
e2e/
  tsconfig.json             # Strict editor/CI typecheck for E2E files
  fixtures/
    test.ts                 # Custom test.extend(...) fixtures & helper exports
    mock-llm-server.ts      # Optional zero-dep OpenAI-compatible HTTP/SSE server
    mock-mcp-server.ts      # Optional zero-dep Streamable HTTP MCP server
  specs/
    01-routes-and-chrome.spec.ts
    02-chat-streaming.spec.ts
```

## `playwright.config.ts`

Use an array of `webServer` entries when tests depend on local mock servers alongside the Next.js app. Wait on lightweight readiness URLs so Playwright starts tests only after every service returns `2xx`.

```ts
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { defineConfig, devices } from "@playwright/test";

const e2eEnvPath = resolve(__dirname, ".env.e2e");
// Editor test runners and CI tasks may not inherit interactive shell exports.
if (existsSync(e2eEnvPath)) {
  loadEnvFile(e2eEnvPath);
}

const localBaseURL = "http://localhost:3000";
const externalBaseURL = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e/specs",
  testMatch: "**/*.spec.ts",
  workers: 1, // Increase once mock queues & DB records are isolated per worker.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: externalBaseURL ?? localBaseURL,
    actionTimeout: 8_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: externalBaseURL
    ? undefined
    : [
        {
          command: "node e2e/fixtures/mock-llm-server.ts",
          url: "http://127.0.0.1:4000/v1/models",
        },
        {
          command: "node e2e/fixtures/mock-mcp-server.ts",
          url: "http://127.0.0.1:4001/__e2e/counters",
        },
        {
          command: "pnpm run start",
          url: `${localBaseURL}/auth/login`,
          reuseExistingServer: !process.env.CI,
          env: {
            ALLOW_PRIVATE_NETWORK_MCP: "true",
            RATE_LIMIT_CHAT_RPM: "200",
            RATE_LIMIT_UPLOAD_RPM: "200",
          },
        },
      ],
});
```

### Key Configuration Choices

- **Node 22+ native TypeScript & env loading:** Playwright compiles specs/config itself, Node 22+ runs `.ts` mock servers directly with `node e2e/fixtures/*.ts` (no `tsx` required — avoid `enum`, `namespace`, or parameter properties), and `node:process`'s built-in `loadEnvFile` loads `.env.e2e` without `dotenv`.
- **Production vs. dev server:** `pnpm run start` (after `pnpm run build`) avoids slow on-demand compilation and HMR flakiness. Use `reuseExistingServer: !process.env.CI` so local runs reuse an already-running healthy server while CI always starts fresh.
- **Healthcheck URL:** Point `webServer.url` at a lightweight public route (e.g., `/auth/login`) instead of an authenticated route that redirects with `307`.
- **Single worker initially:** When specs share a single mock FIFO queue or a single background worker (e.g., Inngest dev server hardcoded to `:3000`), keep `workers: 1`. Scale to parallel workers only after routing mock requests by a per-test header or run ID.
- **Retain artifacts on failure:** `trace: "retain-on-failure"`, `screenshot: "only-on-failure"`, and `video: "retain-on-failure"` preserve debugging data without bloating passing runs. In CI, `trace: "on-first-retry"` is a leaner alternative when `retries >= 1`.

> **Official note:** Per [Playwright's `webServer` docs](https://playwright.dev/docs/test-webserver), `reuseExistingServer` only skips launching a new process; if you already started `next start` manually, your `webServer.env` overrides will **not** be injected into the running server.

## `package.json` Scripts

```json
{
  "scripts": {
    "test:e2e": "playwright test",
    "test:e2e:ui": "playwright test --ui",
    "test:e2e:headed": "playwright test --headed",
    "test:e2e:report": "playwright show-report"
  }
}
```

## Toolchain Isolation

Every supporting tool in a Next.js repo needs to ignore or properly scope E2E files:

### 1. `vitest.config.ts`
Prevent Vitest from collecting Playwright `.spec.ts` files:
```ts
test: {
  exclude: [
    "**/node_modules/**",
    "**/.next/**",
    "**/e2e/**",
    "playwright.config.ts",
  ],
}
```

### 2. `tsconfig.json` and `e2e/tsconfig.json`
Keep Playwright types out of `next build`, while retaining strict typechecking for E2E files:

```json
// tsconfig.json
{
  "exclude": ["node_modules", "__tests__/**/*", "e2e/**/*", "playwright.config.ts"]
}
```

```json
// e2e/tsconfig.json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "incremental": false,
    "types": ["node"]
  },
  "include": ["**/*.ts", "../playwright.config.ts"],
  "exclude": []
}
```
Run `tsc --noEmit -p e2e/tsconfig.json` to typecheck E2E files explicitly.

### 3. `.gitignore`
Ignore generated artifacts and auth state:
```gitignore
/test-results/
/playwright-report/
/e2e/.auth/
.env.e2e
```

### 4. Linter & Dead-Code Analyzers
- **Biome / ESLint:** Include `e2e/**` and `playwright.config.ts` in formatting/lint checks so helpers stay strict (`noExplicitAny: "error"`).
- **Fallow (dead-code/health):** Add `"e2e/**"` to `health.ignore` if you don't run E2E through Vitest coverage (otherwise CRAP/coverage rules warn), and register entry files or ignore Playwright spec entrypoints if dead-code checks flag fixtures or `@playwright/test`.

## References

- [Next.js: Testing with Playwright](https://nextjs.org/docs/app/guides/testing/playwright)
- [Playwright: Test Configuration](https://playwright.dev/docs/test-configuration)
- [Playwright: Multiple `webServer`s](https://playwright.dev/docs/test-webserver#multiple-web-servers)
- [Node.js: TypeScript Type Stripping](https://nodejs.org/api/typescript.html)
