---
name: evaluating-app-security
description: Use when auditing, reviewing, or evaluating a web application, API, backend, frontend, or AI-enabled codebase for security vulnerabilities, including access control (IDOR, RLS), data leaks, mass assignment, JWT or webhook verification, injection (SQL, command, path, XSS, prompt), CSRF/CORS, caching, uploads, rate limits, race conditions, ReDoS, or timing attacks.
---

# Evaluating App Security

## Overview

Evaluate web applications across 15 core vulnerability categories by tracing real execution paths, verifying every candidate finding against actual defences, attempting safe local reproduction where feasible, and outputting a concise, uniform security report.

**Core principle:** Never report an unverified guess, and never claim a finding is reproduced without actually observing it in a local run. Violating the letter of the verification gate violates the spirit of a security audit.

## When to Use

Use this skill when:

- Auditing a full repository, service, API, or pull request for security flaws.
- Reviewing AI-generated or rapid-prototype code before deployment.
- Checking authentication, authorisation, payments, file uploads, caching, or LLM tool integrations for exploit paths.

Do NOT use this skill for:

- General code style or refactoring reviews with no security scope.
- Writing exploit payloads against systems you do not own or have permission to audit.

## Audit Workflow

Follow these six steps in order:

1. **Map the Attack Surface**
   Identify the stack, entry points (routes, server actions, webhooks, RPCs, file handlers, LLM tools), authentication mechanism (cookies vs bearer tokens), data layer (ORM, raw SQL, Supabase/RLS), local test setup, and deployment/caching config (CDN, reverse proxy, CORS middleware).

2. **Load Relevant Domain References**
   Load the reference files matching the application's surface from the Domain Index below. For a full security audit, load all four domain files.

3. **Hunt Candidate Findings**
   Inspect actual source code, schemas, middleware, and config files against each applicable vulnerability class. Record exact file paths and line numbers.

4. **Verify Every Candidate Finding**
   Load `references/verification-protocol.md` and run the 5-step verification gate on every candidate. Trace the full request lifecycle (proxy, middleware, handler, service, ORM, database, serializer) before confirming any issue. Drop false positives and separate uninspectable infrastructure gaps from verified findings.

5. **Attempt Local Sandboxed Reproduction**
   Follow the Sandboxed Local Reproduction Protocol in `references/verification-protocol.md` for every verified finding. Run benign, non-destructive invariant checks inside the local test runner or an isolated local dev environment with mock/seed data. If a local run proves an active defence blocks the flaw, drop the finding. If local reproduction is unsafe or the runtime environment is unavailable, mark it `No (Static Only)` with the exact reason.

6. **Generate the Uniform Report**
   Load `references/report-template.md` and emit the report using the exact required layout. Lead with the summary table (including reproduction status), group findings by canonical category, include steps to reproduce for every reproduced finding, and keep prose direct and free of filler.

## Vulnerability Domain Index

Load only the files needed for the target scope, or all four domain files for a full audit:

| Reference File | Categories Covered |
|---|---|
| `references/access-auth-and-data.md` | 1. Broken Access Control, 2. Leaking Private Data to the Client, 3. Overly Trusting the Client, 4. Unverified Cryptographic Signatures |
| `references/input-injection-and-ai.md` | 5. Injection Attacks, 6. Cross-Site Scripting (XSS), 7. Supply Chain Attacks, 8. Prompt Injection |
| `references/browser-cache-and-uploads.md` | 9. CSRF & CORS Misconfigurations, 10. Caching Private Data, 11. Malicious File Uploads |
| `references/concurrency-limits-and-timing.md` | 12. Missing Rate Limits, 13. Race Conditions (TOCTOU), 14. ReDoS (Regular Expression Denial of Service), 15. Timing-Based Attacks |
| `references/verification-protocol.md` | Verification gate, sandboxed local reproduction protocol, false-positive traps across all 15 categories, severity and confidence rubrics |
| `references/report-template.md` | Mandatory report structure, canonical category order, per-finding contract with reproduction status and steps, diagram rules, concise example |

## Mandatory Verification Discipline

Every reported finding MUST pass full-path verification before it enters the report. No exceptions:

- Do NOT flag a missing check in a route handler without checking global middleware, auth guards, ORM scopes, serializers, and database RLS policies.
- Do NOT report a vulnerability from a file name, grep match, or single snippet viewed out of context.
- Do NOT pad the report with theoretical best-practice reminders that are not tied to concrete code in scope.
- Do NOT inflate confidence to `High` when a defence may live outside the repository (such as Cloudflare WAF, CDN cache rules, or external API gateway rate limits). Place uninspectable infrastructure dependencies in the `Needs Infrastructure Verification` section instead.
- Do NOT mark `Reproduced: Yes` unless you actually executed a local check and observed the failing security invariant directly.
- Do NOT run reproduction checks against production, staging, or external third-party services, and do NOT execute destructive floods, live paid-API calls, malicious dependency scripts, or real OS commands.

### Common Rationalisations to Reject

| Excuse | Reality |
|---|---|
| "The handler has no ownership check, so it is obviously IDOR." | Middleware, repository wrappers, or Postgres RLS may enforce ownership. Trace the full path first. |
| "I will include this low-confidence guess just in case." | False positives destroy trust and waste engineering time. Verify it or drop it. |
| "The code uses `SELECT *`, so it leaks private data." | A DTO mapper or GraphQL schema downstream may strip sensitive fields. Inspect what actually leaves the server. |
| "Rate limiting is missing from Express routes." | Rate limiting often sits in Nginx, Cloudflare, or an API gateway. Check infra configs; if absent from repo, flag under Needs Infrastructure Verification, not High confidence. |
| "No CSRF token exists, so it is vulnerable to CSRF." | Bearer tokens in `Authorization` headers are not sent automatically by browsers. CSRF applies to ambient credentials such as cookies. |
| "The bug is obvious from reading the code, so I can mark it reproduced." | Reading code is static verification, not reproduction. Mark `Reproduced: No (Static Only)` unless you executed and observed it locally. |

### Red Flags - STOP and Re-Verify

Stop and trace the code again if you catch yourself writing:

- "This could potentially be vulnerable if..."
- "Consider adding..." without a verified exploit path.
- "Assuming there is no middleware..."
- `Reproduced: Yes` without observed command/test output from this session.
- A finding with no exact file path and line number.
- A fix with no analysis of potential side-effects.

## Report Contract Summary

ALWAYS follow `references/report-template.md` verbatim. Every report MUST contain:

1. Compact **Audit Scope** metadata block.
2. **Summary of Findings** table at the start (`ID`, `Finding`, `Category`, `Severity`, `Confidence`, `Reproduced`, `Location`).
3. **Findings Grouped by Category** using the 15 canonical category headings.
4. For every finding: **Severity**, **Confidence**, **Reproduced**, **Location**, **Why and How It Happens** (with a compact Mermaid diagram for multi-step, cross-origin, cache, race, or prompt-injection flows), **Verification Evidence**, **Steps to Reproduce** (when `Reproduced: Yes`) or **Reproduction Note** (when `Reproduced: No (Static Only)`), **How to Fix**, and **Potential Side-Effects of Fixing**.
5. **Needs Infrastructure Verification** (only when external runtime/infra config cannot be read in-repo).
6. **Categories With No Verified Findings** (compact audit trail).
