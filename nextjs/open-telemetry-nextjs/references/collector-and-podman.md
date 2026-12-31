# Local OTel Collector & Podman Compose Setup

Collector-only local observability setup using `otel/opentelemetry-collector-contrib`. Zero UI container overhead; writes rotating newline-delimited OTLP JSON (`telemetry.jsonl`) compatible with `grep`, `otelite`, and VS Code OTel extensions.

## 1. Opt-in `docker-compose.yml` Profile

Use `profiles: ["otel"]` so default `podman compose up -d` stays untouched.

```yaml
services:
  inngest:
    image: inngest/inngest:v1.45.1
    network_mode: host
    environment:
      - INNGEST_DEV=1
      - INNGEST_EXPERIMENTAL_PROM_METRICS=1 # Exposes per-function counters on :8288/metrics

  rustfs:
    image: rustfs/rustfs:1.0.0-alpha.47
    environment:
      # Empty by default; set to http://otel-collector:4317 (gRPC only!) when --profile otel is active
      - RUSTFS_OBS_ENDPOINT=${RUSTFS_OBS_ENDPOINT:-}

  otel-collector:
    image: otel/opentelemetry-collector-contrib:latest
    profiles: ["otel"]
    # Root inside rootless Podman maps to host UID so the file exporter can write ./tmp/otel
    user: "0:0"
    command: ["--config=/etc/otel-collector-config.yaml"]
    ports:
      - "4317:4317" # OTLP gRPC
      - "4318:4318" # OTLP HTTP
    extra_hosts:
      - "host.containers.internal:host-gateway" # Reaches host-networked Inngest (:8288)
    volumes:
      - ./otel-collector-config.yaml:/etc/otel-collector-config.yaml:ro,Z
      - ./tmp/otel:/var/log/otel:rw,Z
    restart: unless-stopped
```

### Runtime Pitfalls
- **Rootless Podman vs rootful Docker (`user: "0:0"`)**: `otelcol-contrib` runs as UID `10001`, which fails with `permission denied` writing to a host-owned `./tmp/otel` directory. `user: "0:0"` solves this cleanly in rootless Podman (files stay owned by your host user). On rootful Docker, prefer a pre-created directory owned by `10001:10001` or `user: "${UID:-1000}:${GID:-1000}"` instead of `0:0`.
- **SELinux labels (`:Z`)**: Required on Fedora/RHEL Podman hosts so containers can read the config and write `./tmp/otel`.
- **RustFS gRPC requirement**: `rustfs:1.0.0-alpha.47` supports `RUSTFS_OBS_ENDPOINT` **only over gRPC (`:4317`)**, not HTTP (`:4318`). Verify flag names on newer RustFS releases via `podman exec <container> /usr/bin/rustfs --help`.
- **Disk growth**: 15s Prometheus scrapes of Qdrant (~115 metric data points) + Inngest write roughly ~8–10 MB/hour. Keep `tmp/` gitignored and configure rotation (`max_megabytes: 50`, `max_backups: 3`, `max_days: 7`).
- **Port conflict**: Never bind host port `3000` (reserved for `next dev`).

## 2. `otel-collector-config.yaml`

Minimal config receiving OTLP (`4317`/`4318`) and scraping Qdrant/Inngest Prometheus `/metrics`:

```yaml
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 0.0.0.0:4317
      http:
        endpoint: 0.0.0.0:4318
  prometheus:
    config:
      scrape_configs:
        - job_name: qdrant
          scrape_interval: 15s
          static_configs:
            - targets: ["qdrant:6333"]
        - job_name: inngest
          scrape_interval: 15s
          static_configs:
            - targets: ["host.containers.internal:8288"]

processors:
  batch:

exporters:
  debug:
    verbosity: basic
  file:
    path: /var/log/otel/telemetry.jsonl
    rotation:
      max_megabytes: 50
      max_days: 7
      max_backups: 3

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug, file]
    logs:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug, file]
    metrics:
      receivers: [otlp, prometheus]
      processors: [batch]
      exporters: [debug, file]
```

### Collector `batch` Processor Deprecation (v0.165+ → 2027)
In `otelcol-contrib` `v0.165.0+` (including `0.167.0`), the classic `batch` processor emits deprecation warnings and is scheduled for removal in May 2027 (`v0.177.0`).
- **Preferred migration (exporter-level batching)**: Remove `batch` from `processors: []` and enable `sending_queue.batch.enabled: true` on exporters that support `sending_queue` (e.g., `otlp`), sizing `queue_size` for post-batching semantics.
- **Alternative (`queue_batch` processor)**: If sharing one batch buffer across exporters (such as `[debug, file]`), replace `batch` with `queue_batch`:
  ```yaml
  processors:
    queue_batch:
      queue_size: 1000
      batch:
        enabled: true
        min_size: 8192
        flush_timeout: 200ms
  ```
- **Docs**: [Collector Batching Migration](https://opentelemetry.io/blog/2026/collector-batching-migration/)

## 3. Starting & Inspecting Locally

```bash
mkdir -p tmp/otel
RUSTFS_OBS_ENDPOINT=http://otel-collector:4317 podman compose --profile otel up -d
```

App `.env.local`:
```dotenv
OTEL_SERVICE_NAME=ai-client
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

Quick verification of `tmp/otel/telemetry.jsonl`:
```bash
grep -o '"resourceSpans"\|"resourceLogs"\|"resourceMetrics"' tmp/otel/telemetry.jsonl | sort | uniq -c
grep -o '"key":"service.name","value":{"stringValue":"[^"]*"}' tmp/otel/telemetry.jsonl | sort | uniq -c
```

## 4. Self-Hosted Production

Replace `[debug, file]` in `otel-collector-config.yaml` with an `otlp` exporter pointing at your backend (Grafana Tempo/Loki/Mimir, Jaeger, SigNoz, Honeycomb, Datadog, etc.) — zero app code changes required.
