# Local Mock Servers for AI, SSE, and MCP

When testing AI chat, RAG, background workflows, or MCP connectors in Next.js, browser `page.route()` cannot intercept Server Components, Server Actions, or server-side `fetch()` calls. Run lightweight zero-dependency `node:http` sidecar servers via `playwright.config.ts` `webServer` instead.

## 1. Scriptable OpenAI-Compatible HTTP/SSE Server (`:4000`)

Minimal contract:
- `GET /v1/models` — returns deterministic model IDs (`e2e-chat`, `e2e-no-tools`, `e2e-structured`, `e2e-embed`).
- `POST /v1/chat/completions` — pops the next scripted response from a FIFO queue:
  - Supports `stream: true` (SSE chunks + `data: [DONE]\n\n`) and `stream: false` (JSON for workflow/structured steps).
  - Supports `status` (e.g., `500`) to test upstream error surfaces.
  - Supports `text`, `tail`, and `delayMs` to test mid-stream **Stop** and **reload/reconnect** recovery.
  - Supports `tool: { id, name, arguments }` with `finish_reason: "tool_calls"` to trigger real tool approval gates, subagent delegation, and RAG lookups.
- `POST /v1/embeddings` — hashes input text with SHA-256 into a normalized fixed-dimension vector so vector/hybrid search is deterministic with zero API cost.
- Control endpoints: `POST /__e2e/script`, `POST /__e2e/reset`, `GET /__e2e/requests`.

### Critical Node.js 22+ SSE Abort Rule

Never listen to `request.on("close")` to detect client disconnects on streaming responses — in Node.js 22+, it fires as soon as the request body finishes reading. Always watch the **response**:

```ts
if (script.tail) {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, script.delayMs ?? 0);
    response.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (response.destroyed) return;
  send({ content: script.tail }, null);
}
send({}, finishReason);
response.end("data: [DONE]\n\n");
```

### Typed Test Helpers (`e2e/fixtures/test.ts`)

Expose minimal wrappers so specs script replies and inspect server-side requests cleanly:

```ts
const MOCK_URL = "http://127.0.0.1:4000";

export async function scriptReply(data: {
  text?: string;
  status?: number;
  delayMs?: number;
  tail?: string;
  tool?: { id: string; name: string; arguments: string };
}) {
  const response = await fetch(`${MOCK_URL}/__e2e/script`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  expect(response.status).toBe(204);
}

export async function mockRequests(): Promise<unknown[]> {
  const response = await fetch(`${MOCK_URL}/__e2e/requests`);
  expect(response.ok).toBe(true);
  return response.json();
}
```

### Upstream Retry Script Tip

When testing upstream `500` handling, remember the AI SDK or backend may retry failed requests automatically. Script multiple failures before sending the message:

```ts
for (let attempt = 0; attempt < 3; attempt += 1) {
  await scriptReply({ status: 500 });
}
```

## 2. Minimal Streamable HTTP MCP Server (`:4001`)

Serve two loopback paths (`/mcp-a`, `/mcp-b`) from one `node:http` server to test connector discovery, header persistence, and tool-name collision isolation:

- Handle JSON-RPC methods: `initialize` (return `protocolVersion`, `capabilities: { tools: {} }`, `serverInfo`), `tools/list` (expose identical raw tool name e.g. `qa_echo`), `tools/call` (increment per-endpoint counter, return distinct marker `MARKER_A` / `MARKER_B`), and `ping`.
- Return `202` for notifications (requests with `message.id === undefined`) and `-32601` for unknown methods.
- Reject non-`POST` with `405` and `Allow: POST`.
- Track custom headers (e.g., `request.headers["x-e2e-marker"]`) so tests can confirm saved encrypted headers are sent even if secret inputs render blank on reload.
- Expose `GET /__e2e/counters` and `POST /__e2e/reset`.

### SSRF Loopback Guard

Production Next.js apps typically block private/loopback MCP URLs (`127.0.0.1`). Set the app's explicit dev/test opt-in (e.g., `ALLOW_PRIVATE_NETWORK_MCP=true`) inside `playwright.config.ts` `webServer.env` — never weaken the production guard itself.

## 3. Testing Background Jobs (e.g., Inngest)

- **Port alignment:** If a local background runner (like Inngest dev) points at a fixed callback URL (`http://127.0.0.1:3000/api/inngest`), Playwright **must** run the app on that exact port.
- **Polling convergence:** Background step completion and DB writes happen asynchronously after UI events. Use `expect.poll()` for backend/mock logs and `expect(async () => { await page.reload(); ... }).toPass({ timeout: 20_000 })` for eventual DB persistence.
- **Single worker:** Keep `workers: 1` when tests share one mock FIFO queue or background dev worker.

## References

- [OpenAI API Reference: Chat Completions](https://platform.openai.com/docs/api-reference/chat)
- [Model Context Protocol: Streamable HTTP Transport](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
- [Node.js HTTP Server `response` events](https://nodejs.org/api/http.html#event-close)
