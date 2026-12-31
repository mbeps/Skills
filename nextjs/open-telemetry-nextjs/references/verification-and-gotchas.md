# Verification, Testing & Production Gotchas

## 1. Environment Schema (`config/env.ts`)

Keep all OTel env vars optional and validated via Zod so unset values never crash startup or alter default behavior:

| Variable | Schema | Default / Behavior |
| --- | --- | --- |
| `OTEL_SERVICE_NAME` | `z.preprocess(emptyToUndefined, z.string().min(1).default("ai-client"))` | Used by `registerOTel()` and `@logtape/otel` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `z.preprocess(emptyToUndefined, z.url().optional())` | Unset disables OTLP export and LogTape OTel sink |
| `OTEL_EXPORTER_OTLP_HEADERS` | `z.preprocess(emptyToUndefined, z.string().optional())` | Parsed natively by `@vercel/otel` / `@logtape/otel` |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `z.enum(["http/protobuf", "http/json", "grpc"]).optional()` | Note: `@vercel/otel` handles HTTP (`http/protobuf`, `http/json`) and falls back with a warning on `grpc` |
| `VERCEL` | `z.preprocess(emptyToUndefined, z.string().optional())` | Enables `@vercel/otel` `"auto"` spanProcessor on Vercel |

## 2. Vitest Testing Recipes

### `process.env.NEXT_RUNTIME` Teardown Trap
Assigning `process.env.NEXT_RUNTIME = undefined` coerces the value to the **literal string `"undefined"`**, failing `z.enum(["nodejs", "edge"]).optional()` after `vi.resetModules()`. Always delete it when it was originally unset:

```typescript
afterEach(() => {
  if (originalRuntime === undefined) {
    delete process.env.NEXT_RUNTIME;
  } else {
    process.env.NEXT_RUNTIME = originalRuntime;
  }
  vi.restoreAllMocks();
});
```

### Mocking `instrumentation.ts`
Use `vi.resetModules()` + `vi.doMock(...)` for `@vercel/otel`, `@ai-sdk/otel`, `ai`, `@opentelemetry/instrumentation-pg`, `@opentelemetry/instrumentation-aws-sdk`, `inngest/experimental`, `@/lib/inngest/client`, `@/config/env`, and `@/lib/logger`. In Vitest 5, class constructor mocks must use `function` expressions (not arrow functions):

```typescript
const PgInstrumentation = vi.fn(function (this: unknown) {
  return pgInstance;
});
```

Test at least 4 paths:
1. `NEXT_RUNTIME === "edge"` → no OTel imports or calls.
2. Neither `OTEL_EXPORTER_OTLP_ENDPOINT`, `VERCEL`, nor dev mode active → `configureLoggingSync()` runs, OTel skipped.
3. Dev mode without OTLP endpoint → `spanProcessors: [inngestProcessorInstance]` (no `"auto"`), calling `register()` twice is idempotent.
4. `OTEL_EXPORTER_OTLP_ENDPOINT` or `VERCEL` set → `spanProcessors: ["auto", inngestProcessorInstance]` and `registerTelemetry()` called once.

### Scoped Coverage Command (`pnpm`)
Use `pnpm exec vitest run --coverage <paths> --coverage.include=<source>` (avoid an extra `--` after `pnpm run test:coverage` in pnpm 12, which can trigger the full suite).

## 3. Quality Gates

```bash
pnpm run typecheck
pnpm run lint:fix && pnpm run lint
pnpm run build
pnpm run fallow:dead-code
pnpm peers check
```

- **Peer dependency mismatches**: Check `pnpm peers check` after install (e.g., `@ai-sdk/otel` vs `ai` minor range, `@vercel/otel` vs `@opentelemetry/instrumentation` / `@opentelemetry/sdk-logs` range). Confirm both `typecheck` and `next build` pass, and test an actual AI call before ignoring warnings.

## 4. Two-Mode Live Smoke Test

1. **Default dev (OTel profile OFF, `OTEL_EXPORTER_OTLP_ENDPOINT` unset)**:
   - Confirm zero `ECONNREFUSED localhost:4318` errors in terminal.
   - Confirm Inngest Dev Server (`http://127.0.0.1:8288`) shows nested extended spans inside a run timeline.
2. **OTel profile ON (`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`)**:
   - Trigger a real authenticated request/chat turn (hits Next.js route → Drizzle/`pg` → Qdrant `fetch` → S3/RustFS → AI SDK `streamText` → Inngest → LogTape).
   - Confirm `./tmp/otel/telemetry.jsonl` contains `resourceSpans`, `resourceLogs`, and `resourceMetrics` for all expected `service.name` values.
   - Confirm LogTape log records carry matching `traceId`/`spanId` from the request span.
   - Confirm collector logs show zero `permission denied` or scrape target errors.

## 5. Managed Production Mapping (Zero App Code Changes)

| Component | Dev / Self-Hosted | Managed Production |
| --- | --- | --- |
| **Next.js 16** | `OTEL_EXPORTER_OTLP_ENDPOINT` → Collector | Vercel OTel integration / Log Drain |
| **AI SDK v7** | Same OTLP stream | Same OTLP stream |
| **LogTape v2** | Same OTLP stream | Same OTLP stream |
| **Inngest v4** | Dev Server (`:8288`) + Prometheus scrape | Inngest Cloud Extended Traces |
| **PostgreSQL** | `PgInstrumentation` (app-side) | Neon native OTLP metrics/logs export |
| **Qdrant** | Prometheus `:6333/metrics` | Qdrant Cloud `/sys_metrics` |
| **S3 / RustFS** | `AwsInstrumentation` + `RUSTFS_OBS_ENDPOINT` (gRPC `:4317`) | Cloud storage provider metrics |
