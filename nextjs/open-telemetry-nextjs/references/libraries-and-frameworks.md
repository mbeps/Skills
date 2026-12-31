# Libraries & Frameworks Integration

Reference guide for integrating common Next.js ecosystem libraries with a single `@vercel/otel` global `TracerProvider`.

## 1. Vercel AI SDK (`@ai-sdk/otel`)

Starting in AI SDK v7, register telemetry **once** at startup instead of passing `experimental_telemetry` to every `streamText`/`generateText`/`embed*` call.

```bash
pnpm add @ai-sdk/otel
```

```typescript
import { OpenTelemetry } from "@ai-sdk/otel";
import { registerTelemetry } from "ai";

registerTelemetry(new OpenTelemetry());
```

- **Privacy defaults (`@ai-sdk/otel@1.0.214`)**: There are no `recordInputs`/`recordOutputs` flags. Body-capturing options (`embedding`, `reranking`, `experimental_decision`, `experimental_extraction`, `runtimeContext`, `headers`, `toolChoice`, `schema`) are optional booleans defaulting to omitted/off.
- **Span naming & metadata**: Pass optional `telemetry: { functionId, metadata }` per call when you want custom grouping or non-sensitive IDs.
- **Legacy compatibility**: `@ai-sdk/otel` also exposes `LegacyOpenTelemetry` for older span schemas if migrating existing dashboards.
- **Peer version note**: Verify `@ai-sdk/otel` peer range against `ai` (`pnpm peers check`).
- **Docs**: [AI SDK Telemetry](https://ai-sdk.dev/docs/ai-sdk-core/telemetry)

## 2. LogTape v2 (`@logtape/otel`)

Keep `configureLoggingSync()` synchronous and `sinks.console` untouched so 50+ `getLogger()` callers and Vitest suites stay unchanged. Attach the OTel sink only outside tests when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

```bash
pnpm add @logtape/otel @opentelemetry/api-logs @opentelemetry/sdk-logs
```

```typescript
import { getOpenTelemetrySink } from "@logtape/otel";

const useOtelSink = !isTest && Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT);
if (useOtelSink) {
  sinks.otel = getOpenTelemetrySink({
    serviceName: env.OTEL_SERVICE_NAME, // Pass explicitly so Zod defaults apply
    exceptionAttributes: "semconv",     // Emits exception.type, exception.message, exception.stacktrace
  });
}
```

- **Trace correlation**: Automatically attaches active `traceId`/`spanId` from `@opentelemetry/api` on every log emitted inside a request, AI call, or Inngest step.
- **Protocol resolution (no `loggerProvider`)**: `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL` → `OTEL_EXPORTER_OTLP_PROTOCOL` → default `"http/json"`.
- **Error modes**: `"semconv"` (default), `"raw"` (JSON string), or `false`.
- **Docs**: [LogTape OpenTelemetry Sink](https://logtape.org/manual/otel)

## 3. Inngest v4 (`inngest/experimental`)

When `@vercel/otel` owns the global `TracerProvider`, **do not** install `@inngest/otel` or leave `extendedTracesMiddleware` on default `"auto"`.

```typescript
// lib/inngest/client.ts
import { Inngest } from "inngest";
import { extendedTracesMiddleware } from "inngest/experimental";

export const inngest = new Inngest({
  id: "my-app",
  middleware: [extendedTracesMiddleware({ behaviour: "off" })],
});
```

Then register `new InngestSpanProcessor(inngest)` in `registerOTel({ spanProcessors: [...] })` inside `instrumentation.ts`.

| `behaviour` option | When to use |
| --- | --- |
| `"off"` | Bringing your own `TracerProvider` (`@vercel/otel` or `NodeSDK`) with `InngestSpanProcessor` |
| `"extendProvider"` | Attaching to an existing provider without creating a new one |
| `"auto"` (default) | Standalone Inngest setup with no competing global provider |

- Keep `lib/inngest/client.ts` free of DB/route imports to prevent circular dependencies with `instrumentation.ts`.
- Inngest Dev Server (`http://127.0.0.1:8288`) receives nested extended spans even when no external OTLP endpoint is set.
- **Docs**: [Inngest Extended Traces](https://www.inngest.com/docs/features/inngest-functions/observability/extended-traces)

## 4. Database ORMs & Drivers

Choose **one** instrumentation per DB pipeline to avoid redundant spans.

### Drizzle ORM + `pg` (`node-postgres`)
Drizzle has no proprietary OTel engine; instrument the underlying `pg` driver.

```bash
pnpm add @opentelemetry/instrumentation-pg
```

```typescript
new PgInstrumentation({
  // enhancedDatabaseReporting: true, // Optional: include query parameter details (mind PII)
})
```

### Prisma ORM
Use Prisma's official instrumentation package instead of `PgInstrumentation`.

```bash
pnpm add @prisma/instrumentation
```

```typescript
import { PrismaInstrumentation } from "@prisma/instrumentation";
// Add new PrismaInstrumentation() to registerOTel({ instrumentations: [...] })
```

- Instantiate `PrismaClient` / `pg.Pool` lazily or after `register()` runs.
- **Managed Postgres**: Neon supports native OTLP metrics/logs export with zero app code changes.
- **Docs**: [Prisma OpenTelemetry](https://www.prisma.io/docs/orm/prisma-client/observability-and-logging/opentelemetry-tracing)

## 5. AWS SDK v3 / S3 / RustFS / MinIO

```bash
pnpm add @opentelemetry/instrumentation-aws-sdk
```

```typescript
new AwsInstrumentation({ suppressInternalInstrumentation: true })
```

- `suppressInternalInstrumentation: true` avoids duplicate child HTTP `fetch`/socket spans for every S3 request.
- Covers AWS S3, Cloudflare R2, MinIO, and RustFS client calls from `@aws-sdk/client-s3`.

## 6. Qdrant, MCP & Remote LLM HTTP

- `@qdrant/js-client-rest`, remote HTTP MCP clients, and OpenAI-compatible HTTP calls use global `fetch`.
- Covered automatically when `"auto"` is included in `registerOTel({ instrumentations: ["auto", ...] })`.
- Customize URL filtering or header propagation via `instrumentationConfig.fetch`:

```typescript
instrumentationConfig: {
  fetch: {
    ignoreUrls: [/\/healthz$/],
    propagateContextUrls: [/api\.example\.com/],
  },
}
```

- **Qdrant server metrics**: Scrape `:6333/metrics` via Prometheus receiver in dev/self-hosted, or use `/sys_metrics` on Qdrant Cloud.

## 7. Better Auth & Other Loggers

- **Better Auth**: Requests and DB queries are automatically covered by Next.js route spans + `pg`/`Prisma` spans.
- **Alternative loggers (Pino / Winston)**: If a project uses Pino or Winston instead of LogTape, `@opentelemetry/instrumentation-pino` or `@opentelemetry/instrumentation-winston` inject `trace_id`/`span_id` fields into structured JSON logs. Do not mix multiple log correlation instrumentations on the same logger.

## 8. Bundling & `serverExternalPackages`

Add OTel packages to `serverExternalPackages` in `next.config.ts` **only** if `next build` (Webpack/Turbopack) or standalone Docker tracing reports missing dynamic modules (e.g. `import-in-the-middle`, `@opentelemetry/instrumentation-pg`). Next.js 16 + Turbopack often bundles cleanly without any manual list.
