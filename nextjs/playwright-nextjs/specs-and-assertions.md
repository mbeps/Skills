# Next.js Spec Patterns and Assertions

## 1. Exact HTTP Status Codes (Bypassing `loading.tsx` Masking)

In Next.js App Router, streaming `loading.tsx` boundaries can serve a `not-found.tsx` UI under HTTP `200` if status isn't enforced in middleware/proxy before streaming starts. Always assert the navigation response status directly:

```ts
const response = await page.goto(`/chats/${randomUUID()}`);
expect(response?.status()).toBe(404);
await expect(page.getByText("Chat not found", { exact: true })).toBeVisible();

// Also verify malformed URI handling (400) and encoded built-in IDs (200).
expect((await page.goto("/agents/%E0%A4%A"))?.status()).toBe(400);
expect((await page.goto("/agents/builtin%3Aresearcher"))?.status()).toBe(200);
```

## 2. Web-First Assertions vs. `expect.poll` vs. `expect().toPass()`

| Tool | Use When | Example |
| --- | --- | --- |
| `expect(locator)...` | DOM state that auto-retries | `await expect(page.getByRole("button", { name: "Approve" })).toBeVisible()` |
| `expect.poll(fn, opts)` | Non-DOM async values (mock request logs, MCP counters, REST APIs) | `await expect.poll(mockRequests, { timeout: 15_000 }).toHaveLength(3)` |
| `expect(async () => ...).toPass(opts)` | Multi-step retry (reload + assert DB convergence) | Verify stopped stream or denied job persisted cleanly |

```ts
// Reload until persisted partial state converges (no arbitrary sleeps).
await expect(async () => {
  await page.reload();
  await expect(page.getByText(partial, { exact: true })).toBeVisible({ timeout: 1_000 });
}).toPass({ timeout: 15_000 });
await expect(page.getByText(lateTail.trim())).toHaveCount(0);
```

## 3. Assert on Side Effects, Not Model Prose

For AI tools, subagent delegation, RAG retrieval, and MCP headers, UI text can look right even when the backend skipped the real call. Assert on the actual request payload received by your mock server:

```ts
// Verify the KB Reader subagent actually received the indexed chunk via search_kb_chunks.
const reader = (await mockRequests()).find((entry) => {
  const serialized = JSON.stringify(entry);
  return serialized.includes("search_kb_chunks") && serialized.includes("COBALT 921");
});
expect(reader, "KB Reader received the indexed excerpt as model context").toBeDefined();
```

For tool approvals, verify `mockRequests()` contains `{ role: "tool", tool_call_id: "..." }` only **after** clicking Approve, and stays at length `1` before approval (even across `page.reload()`).

## 4. File Uploads and Downloads

- **In-memory upload** (no fixture file clutter):
  ```ts
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "qa-reference.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("The fixture reference code is COBALT 921."),
  });
  ```
- **Static bundle upload** (e.g., ZIP skill package): pass the repo-relative path `"e2e/fixtures/qa-skill.zip"`.
- **Download + cross-account import round-trip**:
  ```ts
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Selected (JSON)", exact: true }).click();
  const download = await downloadPromise;
  const filePath = await download.path();
  await recipient.locator('input[type="file"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/json",
    buffer: await readFile(filePath),
  });
  ```

## 5. Rich-Text Editors (BlockNote / ContentEditable)

Editors that flush state on blur can silently lose text when a user submits immediately. Reproduce the exact user action with `pressSequentially` and click submit without blurring first, then `page.reload()` to prove persistence:

```ts
await page.getByRole("tabpanel", { name: "Rich Text" }).getByRole("textbox").pressSequentially(text);
await page.getByRole("button", { name: "Create Prompt", exact: true }).click();
await page.reload();
await expect(page.getByRole("link", { name: /QA rich text prompt/ })).toContainText(text);
```

## 6. Multi-Actor RBAC and Sharing

Test `owner`, `recipient`, and `unrelated` actors in the same spec using isolated browser contexts (`openActor`). Always test:
- Direct deep-link to a restricted tab (e.g., `?tab=danger`) falls back safely
- Forbidden controls have `toHaveCount(0)` (not just disabled)
- Role escalation/downgrade updates permissions after reload
- Unrelated accounts receive `404` / "Not found" (avoid leaking resource existence)

## 7. Responsive Viewports and Keyboard Focus Return

Verify dialogs/drawers (Radix, Vaul) across desktop (`1280×800`) and mobile (`390×844`):
- Open via keyboard (`trigger.focus()`, `Enter`)
- Close via both button (`Dismiss`) and `Escape`
- Assert `await expect(trigger).toBeFocused()` immediately — before pressing `Tab`
- Test resizing across the responsive breakpoint (`md` / `768px`) while the dialog is open to confirm state does not reset

## 8. Locators and Noise Filtering

- Prefer `getByRole`, `getByLabel`, and `getByPlaceholder` with `{ exact: true }` when collisions are possible.
- Scope assertions to `getByRole("tabpanel", { name: ... })` or `getByRole("dialog", { name: ... })` when duplicate buttons ("Delete", "Save") exist across layers.
- When collecting unexpected network errors (`status >= 400`), ignore aborted Next.js RSC prefetches (`net::ERR_ABORTED`), while still failing on `console.error`, `pageerror`, and hydration mismatch warnings.

## References

- [Playwright: Locators](https://playwright.dev/docs/locators)
- [Playwright: Assertions (`expect.poll`, `toPass`)](https://playwright.dev/docs/test-assertions)
- [Playwright: Downloads & File Uploads](https://playwright.dev/docs/input#upload-files)
