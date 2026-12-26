# Common Architectural Anti-Patterns

This reference catalogues common structural anti-patterns found in modern web and distributed applications, complete with root causes, architectural impacts, and concrete remedies.

---

## 1. The Split-Brain Cache / Competing State Engines

### Architectural Flaw
The application maintains two or more independent caching or storage mechanisms for the exact same entity domain without a unified invalidation protocol. For example, maintaining a global Zustand store for entities, a secondary custom pub/sub store with TTL timers for models, and local `useState` for another resource.

### Failure & Performance Impact
- Mutations in one component invalidate Cache A but leave Cache B with stale data.
- Multiple uncoordinated components mount and trigger duplicate simultaneous server queries for the identical dataset.
- Invalidation events clear in-memory state to empty collections without triggering re-fetches, causing intermittent blank screens.

### Remediation
Consolidate onto a single state architecture. Ensure all resource hydration passes through one coordinator with atomic deduplication of in-flight promises.

---

## 2. Dual-Write Drift without Outbox or Compensation

### Architectural Flaw
A service writes to Database A (e.g., PostgreSQL) and then writes to External Store B (e.g., S3 or a Vector Database) sequentially without a distributed transaction, transactional outbox, or compensating rollback handler.

### Failure & Performance Impact
- If Store B fails, Database A retains the committed record pointing to nonexistent assets.
- If Database A commits first and Store B is wrapped in a `try/catch` that swallows errors, the two datastores drift permanently out of sync.
- Read operations from Store B return stale or missing entities, breaking domain consistency.

### Remediation
- Use the **Compensating Transaction Pattern**: Write the database row first with a `"pending"` status, perform the external store operation, and flip to `"ready"` on success. In the `catch` block, immediately delete or mark `"failed"` the primary row.
- Periodically run an out-of-band reconciliation worker to clean up orphaned external assets.

---

## 3. Phantom Durability / False Workflow Checkpointing

### Architectural Flaw
A durable background workflow engine (e.g., Inngest, Temporal) wraps a multi-step pipeline in a single monolithic `step.run` checkpoint or embeds an uncheckpointed inner loop that executes all domain steps at once.

### Failure & Performance Impact
- If Step 4 fails, the engine retries the entire monolithic checkpoint from Step 1, repeating expensive side-effects, re-billing AI API tokens, and duplicating external mutations.
- When an inner loop handles a pause/review gate, resume mathematics calculates offsets from the outer step index, causing already completed steps to re-execute upon approval.

### Remediation
Map domain steps 1:1 to workflow checkpoints. Each atomic unit of work with external side-effects or latency $>5\text{s}$ must have its own isolated step checkpoint.

---

## 4. Premature Coordinator Flipping in Fan-Out Jobs

### Architectural Flaw
A coordinator function fans out $N$ concurrent child jobs and leaves parent status determination to individual child completion handlers using a query like `WHERE status != 'ready'`.

### Failure & Performance Impact
- If Child 1 completes before Children $2\dots N$ transition from `"ready"` (from a previous run) to `"processing"`, the query sees zero non-ready documents and prematurely marks the entire batch `"completed"` while work is still pending.
- Conversely, if Children $2\dots N$ are in progress, Child 1 marks the coordinator `"stale"` or `"failed"` while other children are running normally.
- Client polling loops observe premature `"stale"` states and re-trigger fan-out in an infinite re-index loop.

### Remediation
Atomically initialise all child records to `"pending"` within the same database transaction before dispatching the fan-out event. Transition the coordinator status only when checking that zero children remain in `"pending"` or `"processing"`.

---

## 5. Synchronous HTTP Blocking on Streaming Hot Paths

### Architectural Flaw
Streaming generation handlers emit every single token or delta by executing an `await` against an external HTTP pub/sub endpoint (or unthrottled `sessionStorage.setItem` on the client).

### Failure & Performance Impact
- Throughput is artificially capped at the network round-trip time of the pub/sub API (e.g., 20ms per token = max 50 tokens/sec), stalling the AI model's native inference stream.
- In client browsers, synchronous JSON serialisation of multi-megabyte thread histories on every incoming character freezes the UI thread ($O(N^2)$ serialisation cost).

### Remediation
- Buffer token streams on the server with a short micro-batch window (e.g., 30–50ms) or flush on word boundaries.
- On the client, throttle local storage caching to debounced intervals ($\ge 500\text{ms}$) and leverage asynchronous memory state for active rendering.

---

## 6. Over-Fetching Text Columns for Structural Metrics

### Architectural Flaw
Application queries select massive text, binary, or JSONB columns (e.g., file contents, prompt catalogues) solely to compute structural metrics like `octet_length`, item counts, or existence checks in application memory.

### Failure & Performance Impact
- Database connection pools saturate transferring megabytes of discarded text over the wire.
- Node.js event loops suffer garbage collection pauses allocating large temporary strings.

### Remediation
Push calculations into the database engine:
- Use `SELECT octet_length(content)` instead of `Buffer.byteLength(r.content)` in application code.
- Project only structural columns (`id, name, description`) when building navigation trees or tool catalogues, loading full content only upon explicit request.

---

## 7. Process-Local In-Memory Singletons in Multi-Instance or Serverless Deployments

### Architectural Flaw
Application services rely on Node.js module-scope variables, `Map`s, or in-memory sets to maintain global locking, abort registries, deduplication windows, or rate limiters across concurrent client requests.

### Failure & Performance Impact
- In serverless, containerised, or autoscaling environments, requests hit different isolated process instances. Process A cannot see or abort streams registered in Process B, leading to orphaned compute runs and broken mutual exclusion.

### Remediation
- For multi-instance deployments, back coordination primitives with centralized state stores (Redis distributed locks, PostgreSQL advisory locks, or database row statuses).
- In pragmatic single-deployment architectures, explicitly document the single-process constraint and provide a documented upgrade path for distributed scaling.

---

## 8. Eternal Defensive Shim Accumulation (Schema Migration Avoidance)

### Architectural Flaw
Runtime services, API decoders, and UI components accumulate indefinite layers of backward-compatibility shims, multi-generation field fallbacks (`a ?? b ?? c`, `args ?? input`, `result ?? output`), and legacy discriminated union variants to support historical database rows, rather than canonicalising stored data in place.

### Failure & Performance Impact
- Type definitions become bloated with optional legacy fields that obscure current business rules.
- Bug fixes require updating $N$ parallel fallback paths across services, serializers, and client renderers.
- Dead branches and deprecated payload shapes resist dead-code elimination and increase bundle size.

### Remediation
Execute an **In-Place Canonical Data Migration**:
- Write an idempotent, transactional migration script that maps legacy database payloads to the current canonical schema across environments.
- Once persisted data conforms to the unified schema, perform a clean-break refactoring: delete all legacy property checks, backward-compatibility shims, and obsolete type branches from application code.

---

## 9. Divergent Live vs Persisted Processing Pipelines

### Architectural Flaw
The application maintains two separate transformation pipelines for the same domain entity: one for transient, real-time incoming events (e.g. live SSE/WebSocket streams) and another for persisted entities rehydrated from storage (e.g. database rows or S3 snapshots).

### Failure & Performance Impact
- Subtle parity drift: Live items and persisted items render with inconsistent timestamps, missing metadata, or differing UI component structures.
- Logic duplication: Business transformations, token accounting, and step extraction logic must be duplicated and synchronised across streaming handlers and persistence loaders.

### Remediation
Introduce a **Single-Pass State Normalizer**:
- Funnel both active streaming chunks and persisted database records into a single, pure transformer function that produces a unified domain model (e.g. strongly-typed discriminated union steps).
- Ensure presentation and consumption layers interact exclusively with the normalized domain model, guaranteeing 100% visual and behavioral parity across live and historical sessions.

---

## 10. Eager Evaluation Churn in Collapsible Hierarchies

### Architectural Flaw
List or timeline views containing high-cardinality nested items (e.g. traces, log entries, message tool calls) eagerly execute expensive operations—such as deep `JSON.stringify`, code highlighting, token estimation, or markdown AST parsing—across all collapsed nodes during initial mount or stream re-renders.

### Failure & Performance Impact
- The UI thread blocks and stutters during incoming streaming updates ($O(N)$ serialisation and render cost per stream delta).
- Heavy DOM nodes and in-memory string trees inflate memory footprint even when 95% of the list remains visually closed.

### Remediation
Implement a **Deferred Evaluation Boundary**:
- Defer all heavy formatting, serialization, and syntax parsing exclusively to expansion containers (e.g. `<CollapsibleContent>` or virtualized viewports) that mount only upon user interaction.
- Keep collapsed summary headers purely dependent on lightweight scalar primitives (e.g. status enum, title, execution duration).

---

## 11. Environment-Forked Client Transport (Dev vs Prod Protocol Split)

### Architectural Flaw
The application maintains bifurcated client implementations based on environment flags (`isDevMode()`, `NODE_ENV === "development"`), such as querying a local GraphQL playground endpoint in development and a separate REST API in production.

### Failure & Performance Impact
- 100% of local developer testing and CI runs exercise dev-specific code paths that never run in production.
- Production REST endpoints remain unexercised until deployment, causing immediate production outages (such as unhandled HTTP 404s on deprecated REST routes).
- Redundant maintenance overhead: payload normalization, status mapping, and test suites are duplicated across both protocols.

### Remediation
Enforce **Environment Protocol Parity**:
- Standardize on a single, shared client implementation across all environments.
- Verify upstream engine API compatibility across local containers and managed cloud offerings; configure environment differences strictly through base URLs and credentials.

---

## 12. Unverified Multi-Tenant Queue Mutation (Cross-Tenant Execution Leak)

### Architectural Flaw
Exposing asynchronous background queue interactions (e.g. cancelling or listing jobs) via client actions or endpoints using raw task/run identifiers without verifying tenant ownership against the triggering event payload.

### Failure & Performance Impact
- Any authenticated user knowing or guessing a run ID can inspect or terminate another tenant's active background jobs.
- Queue management APIs lacking row-level security (RLS) silently execute unauthorized cross-tenant mutations.

### Remediation
Implement **Fail-Closed Async Ownership Verification**:
- Intercept all queue mutations with an ownership check against the triggering event payload (`isMismatchedUser`).
- If user attribution is missing, unparseable, or mismatched, immediately fail closed (`Unauthorized`) before dispatching mutations to the queue engine.

---

## 13. Client-Bundle Server-SDK Pull-Through

### Architectural Flaw
Shared domain constants, enums, or default configuration objects are co-located inside ORM schema files, database helpers, or background-job modules that import server-only SDKs. Client components importing those constants drag server drivers into browser bundles; relocating them into validation schemas that reference config modules often introduces circular imports.

### Failure & Performance Impact
- Browser bundles bloat or fail to build due to transitive Node.js / database driver imports.
- Barrel re-export shims mask the dependency edge and complicate dead-code elimination.

### Remediation
Isolate shared constants and pure types in zero-dependency leaf config modules (no ORM, SDK, or validation-schema imports) and update client and server importers to reference those leaves directly without re-export shims.

---

## 14. Epoch-Less Async Hydration & Stale Cache Resurrection

### Architectural Flaw
Client stores, caches, and detail-page refresh hooks commit async fetch results unconditionally upon resolution, without checking whether a logout, account switch, invalidation, or newer refresh occurred while the request was in flight.

### Failure & Performance Impact
- Responses started before logout or invalidation resurrect cleared tenant data in memory after a reset.
- Overlapping route/entity switches allow slower stale responses to overwrite the currently active entity.

### Remediation
- Track a monotonic `hydrationEpoch` / generation counter on the store or cache and increment it on logout, account switch, and invalidation.
- Capture the expected epoch before starting an async fetch and discard the payload if the current epoch no longer matches when it resolves.

---

## 15. Unguarded Schema-Tightening Migrations

### Architectural Flaw
`CHECK`, `UNIQUE`, or `NOT NULL` database constraints are added in a migration before deployed application code stops producing malformed values, self-loops, or duplicate edge/composite tuples—or without a read-only pre-flight check against existing rows.

### Failure & Performance Impact
- Migrations fail mid-rollout on legacy rows, or live requests trigger raw database constraint errors (`23505`/`23514`) immediately after deploy.

### Remediation
Enforce a strict two-step rollout:
1. Deploy pre-migration application write guards (deduplication, canonical formatting, validation) and run read-only pre-flight queries confirming zero violating rows.
2. Bundle data canonicalization, index drops/additions, and constraints into a single atomic migration.

---

## 16. Inline Binary/Blob Persistence & Asymmetric Storage Paths

### Architectural Flaw
Large binary or base64-encoded payloads (e.g., generated documents, tool-returned files, media) are emitted over realtime event streams and stored inline inside relational text or JSON/JSONB columns, forcing clients to heuristically scan payloads and synthesize `data:` URIs. This frequently coexists with a parallel flow in the same system that already stores the exact same data class in object storage (e.g., S3, GCS) with a lightweight relational pointer row.

### Failure & Performance Impact
- Base64 encoding inflates binary payloads by ~33%, bloating database rows, slowing thread/list hydration, and risking realtime event or SSE payload-size limits.
- Read/render layers duplicate payload scanning, byte-size estimation, and `data:` URI reconstruction on every read.
- Inline outputs cannot be passed downstream as presigned URLs for subsequent operations and bypass centralized object-store size limits, cascade deletes, orphan sweepers, and response-header sanitization (`Content-Disposition: attachment`, active MIME neutralization).
- Parallel flows accumulate duplicate payload extractors and fallback retrieval resolvers.

### Remediation
Standardize on a single **Object-Storage Reference Pattern** across all flows handling the same data class:
1. Intercept binary/base64 payloads server-side; decode, validate size bounds, upload to object storage, and insert a relational attachment/reference row linked to the owning entity.
2. Replace raw inline payloads in persisted metadata and stream events with lightweight metadata pointers (`id`, `name`, `size`, `mimeType`).
3. Consolidate duplicated extractor and fallback-retrieval helpers shared by the parallel flows, and keep a single signed-URL generator enforcing download disposition and MIME safety.
4. Preserve a bounded compatibility path (or run a one-time backfill migration) only for historical records containing inline blobs.

