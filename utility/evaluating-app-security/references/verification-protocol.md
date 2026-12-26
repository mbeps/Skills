# Verification Protocol, Local Reproduction, and Calibration

## Contents

- [1. Mandatory 5-Step Verification Gate](#1-mandatory-5-step-verification-gate)
- [2. Sandboxed Local Reproduction Protocol](#2-sandboxed-local-reproduction-protocol)
- [3. Category-Specific False-Positive Traps](#3-category-specific-false-positive-traps)
- [4. Handling Uninspectable Infrastructure Boundaries](#4-handling-uninspectable-infrastructure-boundaries)
- [5. Severity Calibration Rubric](#5-severity-calibration-rubric)
- [6. Confidence Calibration Rubric](#6-confidence-calibration-rubric)

---

## 1. Mandatory 5-Step Verification Gate

Before any candidate issue enters the final report, execute all five checks. If a candidate fails verification, drop it.

1. **Confirm Reachability**
   Trace from an actual entry point (HTTP route, server action, webhook, WebSocket, job trigger, or rendered UI component) to the vulnerable line. Exclude dead code, unused helpers, or test-only fixtures unless exposed in production builds.

2. **Inspect Upstream Defences**
   Read global middleware, route guards, API gateway/reverse-proxy configs in the repo, input validation schemas, and framework hooks that execute BEFORE the handler. Verify they do not already block or sanitise the attack vector.

3. **Inspect Downstream and Data-Layer Defences**
   Check repository/service wrappers, ORM default scopes, database migrations (RLS policies, `CHECK` constraints, `UNIQUE` indexes), output serializers/DTOs, and response headers (CSP, `Cache-Control`, `Set-Cookie` flags) that execute AFTER the handler.

4. **Construct a Concrete Failure Path**
   Write down the exact precondition (unauthenticated caller, standard user, cross-origin page, or untrusted data source), exact input/request, and exact unauthorised outcome. If you cannot articulate a concrete failure path, it is not a verified finding.

5. **Check Side-Effects of the Proposed Fix**
   Verify the recommended fix matches the repository's actual stack (ORM, framework, runtime, package manager) and trace what legitimate behaviour, tests, clients, or performance characteristics the fix could impact.

---

## 2. Sandboxed Local Reproduction Protocol

After a finding passes the 5-step static verification gate, attempt to reproduce it locally to confirm runtime behaviour and catch hidden framework or middleware defences.

### Safety and Isolation Rules

Follow these boundaries strictly during reproduction:

- **Isolated local environment only:** Run checks exclusively inside the repository's local test suite (Vitest, Jest, Pytest, Go `testing`, JUnit, Supertest) or a local dev instance backed by synthetic/mock seed data. Never target production, staging, live customer data, or external third-party endpoints.
- **Benign invariant checks only:** Verify the missing defence using harmless, non-destructive assertions:
  - Access control / data leaks: assert that a seeded test user receives another mock user's record (`200` instead of `404`), or that a response body contains a sensitive key (`passwordHash`, `resetToken`).
  - Client trust / signatures: assert that a schema accepts an unexpected privileged field (`role`), accepts a negative quantity, or accepts an unsigned webhook/JWT without returning `400`/`401`.
  - Input handling / uploads / headers: assert that a path helper resolves outside the base folder on a dummy sibling path, a route lacks `Cache-Control: private, no-store`, a CORS preflight reflects an untrusted test origin, or an upload validator accepts a harmless `.svg` fixture without executing scripts.
- **Never execute unsafe or destructive tests:** Do NOT run live DoS or heavy ReDoS floods that hang shared machines, live SMS/email/LLM billing calls, malicious `postinstall` package installs, real OS command execution, or external data exfiltration requests. Verify those via unit-level boundary tests (e.g., asserting no length cap before a regex, mocking external clients, or inspecting config) or mark `No (Static Only)`.
- **Leave the repository clean:** Remove temporary scratch test scripts and revert temporary seed mutations after capturing observed output, unless the user explicitly asked to keep regression tests.

### Recording Reproduction Outcomes

Every finding must resolve to one of three outcomes:

| Outcome | Meaning | Report Action |
|---|---|---|
| `Yes` | Executed a local test or local dev check and directly observed the broken security invariant. | Set `Reproduced: Yes` in the summary table and finding header, and include concise numbered **Steps to Reproduce** with observed vs expected output. |
| `No (Static Only)` | Static verification confirmed the flaw, but local execution could not be performed safely or the local environment was unavailable (e.g., diff-only audit, missing local DB/env, external CDN dependency, or unsafe to run). | Set `Reproduced: No (Static Only)` in the summary table and finding header, omit **Steps to Reproduce**, and include a one-line **Reproduction Note** stating why. |
| `Disproved` | Local execution revealed a framework, ORM, middleware, or runtime defence that blocks the issue. | **Drop the finding.** Do not include it in the report. |

Never fabricate observed output or claim `Reproduced: Yes` from mental execution alone.

---

## 3. Category-Specific False-Positive Traps

Check these common false positives across all 15 categories before confirming any finding:

| Category | Common False-Positive Trap | How to Verify |
|---|---|---|
| 1. Broken Access Control | Flagging missing `userId` filter when Postgres RLS or a tenant-scoped ORM extension enforces it automatically. | Read database migrations/RLS policies and Prisma/Drizzle client extensions before confirming. |
| 2. Leaking Private Data to the Client | Flagging `SELECT *` or full ORM fetch when a DTO serializer, GraphQL resolver, or RSC prop boundary strips private fields before sending to the client. | Trace the returned object all the way to `res.json()`, JSX props, or API response schema. |
| 3. Overly Trusting the Client | Flagging `req.body` passed to ORM when a Zod/Joi/Pydantic middleware already strips unknown fields earlier in the pipeline. | Check route-level validation middleware and schema `.strip()` vs `.passthrough()` behaviour. |
| 4. Unverified Cryptographic Signatures | Flagging missing webhook or JWT verification in a controller when Express/Fastify middleware verifies it upstream. | Trace the full route middleware chain from router registration to handler. |
| 5. Injection Attacks | Flagging safe tagged SQL templates (`Prisma.sql\`...\``, Drizzle `sql\`...\``) as SQLi, or flagging `path.join` when input is a server-generated UUID rather than user-controlled text. | Distinguish tagged templates from raw strings (`sql.raw`, `$queryRawUnsafe`), and confirm user control over the input reaching the sink. |
| 6. Cross-Site Scripting (XSS) | Flagging user text interpolated inside standard JSX `{user.comment}` or auto-escaping templates. | Confirm an actual unescaped sink (`dangerouslySetInnerHTML`, `innerHTML`, `v-html`, `href={userUrl}`) is used. |
| 7. Supply Chain Attacks | Flagging missing `.npmrc` `ignore-scripts=true` when the repo uses pnpm v10+ (which blocks dependency build scripts by default unless listed in `onlyBuiltDependencies`). | Inspect lockfile, `packageManager` field, and `pnpm-workspace.yaml` before reporting. |
| 8. Prompt Injection | Flagging Markdown rendering of LLM text when the renderer strips `img` tags (`disallowedElements`, `rehype-sanitize`), CSP blocks external `img-src`, or the model has zero private context or tools. | Verify both the untrusted input path and the actual tool/exfiltration sink. |
| 9. CSRF & CORS Misconfigurations | Flagging missing CSRF tokens on APIs authenticated exclusively via `Authorization: Bearer` headers (never cookies). | Confirm authentication uses ambient credentials (cookies, HTTP Basic, client certs). |
| 10. Caching Private Data | Flagging missing `Cache-Control` on endpoints that inherit `no-store` from global auth middleware or framework defaults (e.g., Next.js dynamic routes using `cookies()`/`headers()`). | Inspect global headers, `next.config`, reverse proxy config, and framework caching defaults. |
| 11. Malicious File Uploads | Flagging SVG or document upload when files are served exclusively from an isolated sandboxed domain with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. | Trace how and from which origin uploaded files are served back to users. |
| 12. Missing Rate Limits | Reporting "No rate limits" as `High` confidence when rate limiting may be configured in Cloudflare, AWS WAF, or Nginx outside the repo. | Search the repo for infra configs (`nginx.conf`, Terraform, `vercel.json`, middleware). If absent from repo, list under `Needs Infrastructure Verification` unless an in-repo limiter is explicitly misconfigured (e.g., IP-only on OTP). |
| 13. Race Conditions (TOCTOU) | Flagging read-then-write when the enclosing transaction uses `SERIALIZABLE` isolation, optimistic locking (`version` column check), or a DB `CHECK`/`UNIQUE` constraint that guarantees safety. | Inspect transaction options, ORM middleware, and SQL schema constraints. |
| 14. ReDoS (Regular Expression Denial of Service) | Flagging a complex regex when upstream schema validation caps string length (e.g., `.max(50)`), or when the runtime uses a linear-time regex engine (Go `regexp`, Rust `regex`, Node `re2`). | Check both input length guards before the regex and the regex engine's execution model. |
| 15. Timing-Based Attacks | Flagging non-constant-time comparison on public, non-secret values (like usernames or public IDs). | Confirm the compared value is an actual secret (API key, HMAC, reset token) or an auth existence check. |

---

## 4. Handling Uninspectable Infrastructure Boundaries

Some security controls live outside application source code (CDN cache rules, WAF/API Gateway rate limits, database RLS managed via cloud UI, S3 bucket policies).

Follow this strict rule:

- If **in-repo code or config** proves the flaw exists (for example, an in-repo IP-only rate limiter on OTP verification, an in-repo wildcard `/account/*` route returning private HTML, or in-repo SQL migrations omitting RLS), report it as a **Verified Finding**.
- If a defence is absent from the repository AND could reasonably live in uninspected external infrastructure, do **NOT** inflate it into a `High`-confidence code finding. Record it concisely in the separate **Needs Infrastructure Verification** section with the exact external setting to check.

---

## 5. Severity Calibration Rubric

Assign severity strictly by exploit impact and reachability, not vague alarmism:

| Severity | Criteria | Examples |
|---|---|---|
| **Critical** | Unauthenticated remote compromise, full account takeover, direct financial theft/bypass, arbitrary command execution, or bulk leak of sensitive user credentials/PII. | Unverified Stripe webhook granting paid plans; SQLi or command injection; missing RLS exposing all users' private records; unverified JWT allowing `role: "admin"` forgery; client-controlled checkout price. |
| **High** | Authenticated cross-tenant/cross-user data access or mutation, Stored XSS on main origin, double-spend race conditions, CORS credential theft, indirect prompt injection exfiltrating private data, or unthrottled financial/OTP abuse. | IDOR reading/deleting other users' invoices; mass assignment escalating own role/credits; race condition withdrawing negative balance; Web Cache Deception leaking private account pages; SVG upload Stored XSS; distributed OTP brute-force. |
| **Medium** | Exploitable flaws with narrower blast radius, higher attacker preconditions, single-user or partial availability impact, or sensitive metadata leakage. | Over-fetching non-credential internal fields (e.g., `stripeCustomerId`); ReDoS on authenticated endpoint; CSRF on low-impact preference change; account enumeration via login timing; supply chain missing release-age cooldown or SRI. |
| **Low** | Defence-in-depth weaknesses with minimal standalone exploitability or high prerequisites. | Sequential IDs where ownership checks ARE enforced; missing `X-Content-Type-Options: nosniff` on safe raster assets; non-constant-time comparison on short-lived low-value nonces. |

---

## 6. Confidence Calibration Rubric

Every verified finding must carry a `High` or `Medium` confidence rating. Never include `Low`-confidence guesses in the confirmed findings list.

- **High:** Full request path traced from entry point to sink with zero mitigating controls in the path, OR directly confirmed via local reproduction (`Reproduced: Yes`).
- **Medium:** Vulnerable code pattern is directly observed and reachable with no in-repo mitigation found, and was not locally reproduced (`Reproduced: No (Static Only)`), where impact depends on a specific runtime condition, deployment setting, or non-trivial precondition (state the exact precondition explicitly in `Verification Evidence`).
