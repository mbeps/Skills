---
name: open-telemetry-nextjs
description: Use when adding, configuring, debugging, or testing OpenTelemetry tracing, metrics, or correlated OTLP logging in a Next.js App Router TypeScript app, including @vercel/otel, AI SDK, LogTape, Inngest, Drizzle/pg, Prisma, AWS SDK/S3, Qdrant, MCP, or local Podman OTel Collector setups.
---

# OpenTelemetry for Next.js

## Overview

Standards-based OpenTelemetry setup for Next.js (App Router, TypeScript) using `@vercel/otel` as the single global `TracerProvider` in `instrumentation.ts`. Keeps Edge and client bundles clean via dynamic Node-only imports, avoids manual per-call spans, and stays silent (`no ECONNREFUSED`) when no OTLP endpoint is configured.

## When to Use

- Bootstrapping tracing, metrics, or trace-correlated logs in Next.js 15/16+ (App Router).
- Connecting `@vercel/otel` with AI SDK, LogTape, Inngest, Drizzle/`pg`, Prisma, AWS SDK/S3, Qdrant, Better Auth, or MCP.
- Fixing missing `fetch` spans, duplicate `TracerProvider` conflicts, `ECONNREFUSED localhost:4318` spam in dev, or Edge/Turbopack bundling errors.
- Running a local Podman/Docker OTel Collector (`otel/opentelemetry-collector-contrib`) with JSONL file export and Prometheus scraping.

## When NOT to Use

- Non-Next.js services (Python, Go, Java, standalone scripts without Next.js `instrumentation.ts`).
- Frontend-only browser RUM/APM setups with no server instrumentation.

## Core Architecture

```text
instrumentation.ts (NEXT_RUNTIME === "nodejs" guard + dynamic imports)
  ├── @vercel/otel registerOTel()   ← single global TracerProvider
  │     ├── instrumentations: ["auto", PgInstrumentation | PrismaInstrumentation, AwsInstrumentation]
  │     └── spanProcessors:   [...("auto" if OTLP/VERCEL), InngestSpanProcessor]
  ├── @ai-sdk/otel registerTelemetry(new OpenTelemetry())
  └── LogTape configureLoggingSync() → @logtape/otel sink (when OTEL_EXPORTER_OTLP_ENDPOINT is set)
```

## Quick Reference

| Concern | Default Pattern | Reference |
| --- | --- | --- |
| **Next.js startup** | `instrumentation.ts` with `if (process.env.NEXT_RUNTIME !== "nodejs") return;` and dynamic `await import(...)` | Inline below |
| **Env config** | Optional `OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_PROTOCOL`, `VERCEL` | Inline below |
| **AI SDK v7** | `registerTelemetry(new OpenTelemetry())` once (replaces per-call `experimental_telemetry`) | [libraries-and-frameworks.md](references/libraries-and-frameworks.md) |
| **LogTape v2** | `getOpenTelemetrySink({ serviceName: env.OTEL_SERVICE_NAME, exceptionAttributes: "semconv" })` only when endpoint is set | [libraries-and-frameworks.md](references/libraries-and-frameworks.md) |
| **Inngest v4** | `extendedTracesMiddleware({ behaviour: "off" })` + `new InngestSpanProcessor(inngest)` | [libraries-and-frameworks.md](references/libraries-and-frameworks.md) |
| **DB / Storage / HTTP** | Drizzle/`pg` (`PgInstrumentation`), Prisma (`PrismaInstrumentation`), S3/RustFS (`AwsInstrumentation`), Qdrant/MCP (`"auto"` `fetch`) | [libraries-and-frameworks.md](references/libraries-and-frameworks.md) |
| **Local Collector** | Opt-in Podman profile (`otel/opentelemetry-collector-contrib`), OTLP `4317`/`4318`, Prometheus scrape, rotating JSONL file | [collector-and-podman.md](references/collector-and-podman.md) |
| **Tests & Prod** | Vitest mocking, `delete process.env.NEXT_RUNTIME`, Vercel/Neon/Qdrant Cloud/Inngest Cloud, peer dep checks | [verification-and-gotchas.md](references/verification-and-gotchas.md) |

## Core `instrumentation.ts` Blueprint

```typescript
import type { Instrumentation } from "next";

let otelRegistered = false;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { configureLoggingSync } = await import("@/lib/logger");
  configureLoggingSync();

  if (otelRegistered) return;

  const { env } = await import("@/config/env");
  // Reuse your project's Inngest/app dev-mode helper (do not use raw Boolean(env.INNGEST_DEV))
  const { isDevMode } = await import("@/lib/inngest/config/is-dev-mode");
  const shouldExportOtlp = Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT || env.VERCEL);
  if (!shouldExportOtlp && !isDevMode()) return;

  const [
    { registerOTel },
    { OpenTelemetry },
    { registerTelemetry },
    { PgInstrumentation },
    { AwsInstrumentation },
    { InngestSpanProcessor },
    { inngest },
  ] = await Promise.all([
    import("@vercel/otel"),
    import("@ai-sdk/otel"),
    import("ai"),
    import("@opentelemetry/instrumentation-pg"),
    import("@opentelemetry/instrumentation-aws-sdk"),
    import("inngest/experimental"),
    import("@/lib/inngest/client"),
  ]);

  registerOTel({
    serviceName: env.OTEL_SERVICE_NAME,
    instrumentations: [
      "auto", // Required: preserves Next.js default fetch tracing (Qdrant, MCP, LLM HTTP)
      new PgInstrumentation(),
      new AwsInstrumentation({ suppressInternalInstrumentation: true }),
    ],
    // Omit "auto" without an OTLP endpoint/VERCEL to avoid localhost:4318 ECONNREFUSED spam
    spanProcessors: [
      ...(shouldExportOtlp ? (["auto"] as const) : []),
      new InngestSpanProcessor(inngest),
    ],
  });

  registerTelemetry(new OpenTelemetry());
  otelRegistered = true;
}
```

## Common Mistakes

| Mistake | Impact | Fix |
| --- | --- | --- |
| Omitting `"auto"` in `instrumentations: [...]` | Silently disables default `fetch` tracing (Qdrant, MCP, LLM HTTP) | Always keep `"auto"` first in the array |
| Leaving `spanProcessors` default when endpoint is unset | `@vercel/otel` defaults to `http://localhost:4318/v1/traces` (`ECONNREFUSED` spam) | Include `"auto"` only when `OTEL_EXPORTER_OTLP_ENDPOINT \|\| VERCEL` is set |
| Leaving Inngest `extendedTracesMiddleware` on `"auto"` | Competing/duplicate `TracerProvider` setup | Pass `{ behaviour: "off" }` and supply `new InngestSpanProcessor(inngest)` |
| Top-level static imports of Node-only OTel packages | Breaks Edge runtime (`proxy.ts` / `middleware.ts`) or client bundles | Guard on `process.env.NEXT_RUNTIME === "nodejs"` and use dynamic `await import(...)` |
| Calling `getOpenTelemetrySink()` without `serviceName` | Falls back to `process.env.OTEL_SERVICE_NAME` (missing Zod default) | Pass `serviceName: env.OTEL_SERVICE_NAME` explicitly |
| Speculatively filling `serverExternalPackages` | Unnecessary Next.js config churn | Only add offending packages if `next build` reports bundling errors |

## Supporting Files

- [references/libraries-and-frameworks.md](references/libraries-and-frameworks.md) — Integration patterns for `@ai-sdk/otel`, `@logtape/otel`, Inngest, Drizzle/`pg`, Prisma, AWS SDK/S3/RustFS, Qdrant, Better Auth, MCP, and alternative loggers.
- [references/collector-and-podman.md](references/collector-and-podman.md) — Opt-in Podman Compose profile, `otel-collector-config.yaml`, `queue_batch`/exporter-level batching migration, rootless vs rootful permissions, and RustFS gRPC rules.
- [references/verification-and-gotchas.md](references/verification-and-gotchas.md) — Vitest testing recipes, coverage flags, `process.env` teardown trap, peer dependencies, live smoke testing, and managed production mapping.

## Official References

- [Next.js OpenTelemetry Guide](https://nextjs.org/docs/app/guides/open-telemetry)
- [`@vercel/otel` on npm](https://www.npmjs.com/package/@vercel/otel)
- [OpenTelemetry Collector Docs](https://opentelemetry.io/docs/collector/)
