# Authentication and Test Fixtures

Choose the lightest strategy that isolates your tests cleanly:

| Strategy | Best For | Pros | Trade-offs |
| --- | --- | --- | --- |
| **Setup Project + `storageState`** | Standard single-user or fixed-role suites | Official Playwright pattern; zero DB code in `e2e/`; fast parallel workers | Shared mutable account state unless tests prefix/clean records |
| **Disposable DB-Seeded Actor Fixtures** | Multi-actor RBAC/sharing, user settings, AI provider/model seeds, strict test isolation | Every test gets fresh UUID users & clean settings; automatic cascade teardown; zero collision with dev data | Localhost DB guard required; slightly slower per-test setup (one transaction) |

---

## Strategy A: Setup Project + `storageState` (Official Pattern)

Log in once in a setup project, save cookies/localStorage to `e2e/.auth/user.json`, and reuse it across dependent test projects.

```ts
// e2e/auth.setup.ts
import { expect, test as setup } from "@playwright/test";

const authFile = "e2e/.auth/user.json";

setup("authenticate", async ({ page }) => {
  await page.goto("/auth/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL("/");

  // Add `{ indexedDB: true }` if auth tokens live in IndexedDB (e.g., Firebase).
  await page.context().storageState({ path: authFile });
});
```

Wire it with `dependencies` in `playwright.config.ts`:

```ts
projects: [
  { name: "setup", testMatch: /.*\.setup\.ts/ },
  {
    name: "chromium",
    use: {
      ...devices["Desktop Chrome"],
      storageState: "e2e/.auth/user.json",
    },
    dependencies: ["setup"],
  },
],
```

Use an empty `test.use({ storageState: { cookies: [], origins: [] } })` inside any spec that verifies unauthenticated redirects or login flows.

---

## Strategy B: Disposable Multi-Actor Fixtures (`test.extend`)

For Next.js apps with Better Auth + Drizzle ORM (or similar) where tests verify sharing, RBAC, provider settings, or workspace imports across separate accounts, create disposable actors per test and delete them in `finally`.

### Key Safety Guards
1. **Verify `baseURL` is local** before touching the database.
2. **Verify `DATABASE_URL` hostname is loopback** (`localhost`, `127.0.0.1`, `[::1]`) so E2E never mutates a staging or production DB.
3. **Use valid UUIDs** for seeded IDs so breadcrumb/route regex validators work identically to production data.
4. **Reset mock servers** inside the fixture right before `await use(actors)`.
5. **Handle auth rate limits (`429`)** using `x-retry-after` / `retry-after` headers.
6. **Close all contexts and delete users** in `finally` (DB `ON DELETE CASCADE` cleans chats, projects, providers, and settings).

```ts
// e2e/fixtures/test.ts
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { test as base, expect, type Page } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { account, user } from "../../drizzle/schemas/auth-schema";

type Actor = "owner" | "recipient" | "unrelated";

export const test = base.extend<{
  actors: Record<Actor, { id: string; email: string; name: string }>;
  actorPassword: string;
  ownerPage: Page;
  openActor: (actor: Actor) => Promise<Page>;
}>({
  actorPassword: randomUUID(),
  actors: async ({ baseURL, actorPassword }, use) => {
    if (baseURL !== "http://localhost:3000") {
      throw new Error("Disposable E2E actors require localhost:3000.");
    }
    for (const path of [".env.production.local", ".env.local", ".env.production", ".env"]) {
      if (existsSync(path)) loadEnvFile(path);
    }
    const databaseURL = process.env.DATABASE_URL;
    if (!databaseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname)) {
      throw new Error("Set DATABASE_URL to local PostgreSQL for E2E.");
    }

    const pool = new Pool({ connectionString: databaseURL, connectionTimeoutMillis: 3000 });
    const db = drizzle(pool);
    const runId = randomUUID();
    const actors = {
      owner: { id: randomUUID(), email: `e2e-owner-${runId}@example.test`, name: "QA Owner" },
      recipient: { id: randomUUID(), email: `e2e-recipient-${runId}@example.test`, name: "QA Recipient" },
      unrelated: { id: randomUUID(), email: `e2e-unrelated-${runId}@example.test`, name: "QA Unrelated" },
    };
    const users = Object.values(actors);

    try {
      const hash = await hashPassword(actorPassword);
      await db.transaction(async (tx) => {
        await tx.insert(user).values(users.map((a) => ({ ...a, emailVerified: true })));
        await tx.insert(account).values(
          users.map((a) => ({
            id: randomUUID(),
            accountId: a.id,
            userId: a.id,
            providerId: "credential",
            password: hash,
            updatedAt: new Date(),
          })),
        );
        // Seed mock provider, enabled models, and userSettings here in the same transaction.
      });

      await expect(await fetch("http://127.0.0.1:4000/__e2e/reset", { method: "POST" })).toHaveProperty("ok", true);
      await use(actors);
    } finally {
      try {
        await db.delete(user).where(inArray(user.id, users.map(({ id }) => id)));
      } finally {
        await pool.end();
      }
    }
  },
  openActor: async ({ actors, actorPassword, browser, baseURL }, use) => {
    const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
    try {
      await use(async (actor) => {
        const context = await browser.newContext({ baseURL });
        contexts.push(context);
        const signIn = () =>
          context.request.post("/api/auth/sign-in/email", {
            // Better Auth checks Origin on POST requests.
            headers: { origin: baseURL ?? "" },
            data: { email: actors[actor].email, password: actorPassword },
          });
        let response = await signIn();
        if (response.status() === 429) {
          const retryAfter = Number(
            response.headers()["x-retry-after"] ?? response.headers()["retry-after"],
          );
          if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter < 30) {
            await delay((retryAfter + 1) * 1000);
            response = await signIn();
          }
        }
        expect(response.status(), `Sign-in for QA ${actor}`).toBe(200);
        return context.newPage();
      });
    } finally {
      await Promise.all(contexts.map((c) => c.close()));
    }
  },
  ownerPage: async ({ openActor }, use) => use(await openActor("owner")),
});

export { expect };
```

### Auth Pitfalls

- **Missing `origin` header on API sign-in:** Better Auth (and similar CSRF-protected auth routes) rejects `context.request.post` without `headers: { origin: baseURL }`.
- **Encrypted DB columns:** Never seed raw placeholder JSON like `'{}'` into columns decrypted with fail-closed crypto helpers; seed `null` or encrypt using the app's own helper and `ENCRYPTION_SECRET`.
- **External blob/vector cleanup:** If a spec uploads files to S3/MinIO/RustFS or vectors to Qdrant, delete the owning entity inside a `try/finally` block in the spec so object/vector storage doesn't drift when an assertion fails.
- **Unauthenticated tests:** Import `{ test, expect }` directly from `@playwright/test` instead of `../fixtures/test` for specs that test anonymous access or `/auth/login`.

## References

- [Playwright: Authentication](https://playwright.dev/docs/auth)
- [Playwright: Test Fixtures](https://playwright.dev/docs/test-fixtures)
- [Playwright: API Request Context](https://playwright.dev/docs/api-testing)
