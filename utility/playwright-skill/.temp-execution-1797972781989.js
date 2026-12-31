const { execFileSync } = require("child_process");
const { randomUUID } = require("crypto");
const { chromium } = require("playwright");

const BASE_URL = "http://localhost:3000";
const USER_ID = "UDpZwaY6ohCJXCbWmdwBnxKeILJVxCeb";
const TEST_EMAIL = "test@example.com";
const TEST_PASSWORD = "Hello123";

function psql(sql) {
  return execFileSync(
    "podman",
    [
      "exec",
      "-i",
      "ai-client_db_1",
      "psql",
      "-U",
      "postgres",
      "-d",
      "better_auth_tutorial",
      "-v",
      "ON_ERROR_STOP=1",
      "-t",
      "-A",
    ],
    { input: sql, encoding: "utf8" },
  ).trim();
}

function sqlLit(val) {
  if (val === null || val === undefined) return "NULL";
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlJson(val) {
  return `${sqlLit(JSON.stringify(val))}::jsonb`;
}

function waitForRunStatus(runId, predicate, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const raw = psql(
      `SELECT json_build_object('status', status, 'current_node_id', current_node_id, 'error_message', error_message, 'node_states', node_states, 'context_data', context_data)::text FROM workflow_run WHERE id = ${sqlLit(runId)};`,
    );
    if (raw) {
      const row = JSON.parse(raw);
      if (predicate(row)) return row;
    }
    execFileSync("sleep", ["0.5"]);
  }
  throw new Error(`Timed out waiting for run ${runId} status`);
}

async function startRunFromWorkflowPage(page, workflowId) {
  await page.goto(`${BASE_URL}/workflows/${workflowId}`, {
    waitUntil: "networkidle",
  });
  const runBtn = page
    .getByRole("button", { name: /^Run$|^Test Run$|^Run Workflow$/i })
    .first();
  await runBtn.waitFor({ state: "visible", timeout: 10000 });
  await runBtn.click();
  try {
    await page.waitForURL(
      (u) =>
        u.pathname.startsWith(`/workflows/${workflowId}/`) &&
        u.pathname.split("/").length >= 4,
      { timeout: 6000 },
    );
  } catch {
    const startBtn = page
      .getByRole("button", { name: /Start Run|Run Workflow|Run Now/i })
      .first();
    if (await startBtn.isVisible().catch(() => false)) {
      await startBtn.click();
    }
    await page.waitForURL(
      (u) =>
        u.pathname.startsWith(`/workflows/${workflowId}/`) &&
        u.pathname.split("/").length >= 4,
      { timeout: 15000 },
    );
  }
  const parts = new URL(page.url()).pathname.split("/").filter(Boolean);
  return parts[parts.length - 1];
}

function insertWorkflow(wfId, name, nodes, edges) {
  psql(`
    INSERT INTO workflow (id, user_id, name, description, canvas_config, approval_config)
    VALUES (
      ${sqlLit(wfId)},
      ${sqlLit(USER_ID)},
      ${sqlLit(name)},
      'QA temp workflow',
      '{"enabled":true,"allowedTypes":["ui"],"defaultType":"ui","sharedCanvas":false}'::jsonb,
      '{"defaultReviewGate":"none","toolApprovalMode":"auto","autoApprovedTools":[]}'::jsonb
    );
  `);
  for (const n of nodes) {
    psql(`
      INSERT INTO workflow_node (id, workflow_id, type, name, position, data)
      VALUES (${sqlLit(n.id)}, ${sqlLit(wfId)}, ${sqlLit(n.type)}, ${sqlLit(n.name)}, ${sqlJson(n.position)}, ${sqlJson(n.data)});
    `);
  }
  for (const e of edges) {
    psql(`
      INSERT INTO workflow_edge (id, workflow_id, source_node_id, target_node_id, source_handle, target_handle)
      VALUES (${sqlLit(randomUUID())}, ${sqlLit(wfId)}, ${sqlLit(e.source_node_id)}, ${sqlLit(e.target_node_id)}, ${sqlLit(e.source_handle || "main")}, ${sqlLit(e.target_handle || "main")});
    `);
  }
}

(async () => {
  const created = { templateIds: [], workflowIds: [] };
  const browser = await chromium.launch({ headless: true });
  const consoleErrors = [];
  const consoleWarnings = [];
  const badResponses = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") {
        consoleErrors.push(text);
      } else if (msg.type() === "warning") {
        if (
          text.includes("StateProvider") ||
          text.includes("uncontrolled") ||
          text.includes("controlled") ||
          text.includes("hydration") ||
          text.includes("Cannot update a component")
        ) {
          consoleWarnings.push(text);
        }
      }
    });
    page.on("pageerror", (err) => {
      consoleErrors.push(`PAGEERROR: ${err.message}`);
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    // Sign in
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    if ((await page.locator('input[type="email"]').count()) === 0) {
      await page.goto(`${BASE_URL}/auth/sign-in`, { waitUntil: "networkidle" });
    }
    await page.locator('input[type="email"]').fill(TEST_EMAIL);
    await page.locator('input[type="password"]').fill(TEST_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((u) => u.pathname === "/", { timeout: 15000 });
    await page.waitForLoadState("networkidle");
    console.log("PASS: Signed in as", TEST_EMAIL);

    // Seed templates
    const roTplId = randomUUID();
    const roTplName = `qa-readonly-ui-${Date.now()}`;
    const gateTplId = randomUUID();
    const gateTplName = `qa-loop-reject-gate-${Date.now()}`;
    created.templateIds.push(roTplId, gateTplId);

    const readOnlySpec = {
      root: "card-ro",
      elements: {
        "card-ro": {
          type: "Card",
          props: {
            title: "Read-Only Dashboard",
            description: "No submitWorkflowInput button here",
          },
          children: ["txt-ro"],
        },
        "txt-ro": {
          type: "Text",
          props: { content: { $state: "/summaryText" } },
          children: [],
        },
      },
    };

    const gateSpec = {
      root: "card-g",
      elements: {
        "card-g": {
          type: "Card",
          props: {
            title: "Loop Reject Gate",
            description: "Interactive gate inside loop",
          },
          children: ["stack-g"],
        },
        "stack-g": {
          type: "Stack",
          props: { direction: "vertical", gap: "md" },
          children: ["lbl-g", "inp-g", "btn-g"],
        },
        "lbl-g": {
          type: "Text",
          props: { content: { $state: "/itemLabel" } },
          children: [],
        },
        "inp-g": {
          type: "Input",
          props: {
            label: "Reviewer Note",
            value: { $bindState: "/reviewerNote" },
          },
          children: [],
        },
        "btn-g": {
          type: "Button",
          props: { label: "Submit Iteration Input", variant: "primary" },
          on: {
            press: {
              action: "submitWorkflowInput",
              params: { decision: "approve" },
            },
          },
          children: [],
        },
      },
    };

    psql(`
      INSERT INTO ui_template (id, user_id, name, description, spec, default_state, enabled)
      VALUES
        (${sqlLit(roTplId)}, ${sqlLit(USER_ID)}, ${sqlLit(roTplName)}, 'QA read-only UI', ${sqlLit(JSON.stringify(readOnlySpec))}, '{"summaryText":"Default RO"}'::jsonb, true),
        (${sqlLit(gateTplId)}, ${sqlLit(USER_ID)}, ${sqlLit(gateTplName)}, 'QA loop reject gate', ${sqlLit(JSON.stringify(gateSpec))}, '{"itemLabel":"init","reviewerNote":""}'::jsonb, true);
    `);

    // ------------------------------------------------------------------
    // TEST 1: Read-only UI artifact at reviewPhase: "after" must NOT hide Approve & Continue
    // ------------------------------------------------------------------
    const roWfId = randomUUID();
    const roStartId = randomUUID();
    const roNodeId = randomUUID();
    created.workflowIds.push(roWfId);
    insertWorkflow(
      roWfId,
      `QA Read-Only UI Review Gate ${Date.now()}`,
      [
        {
          id: roStartId,
          type: "manual_trigger",
          name: "Start",
          position: { x: 0, y: 0 },
          data: { kind: "manual_trigger", variableName: "trigger" },
        },
        {
          id: roNodeId,
          type: "render_ui",
          name: "Read-Only Summary",
          position: { x: 250, y: 0 },
          data: {
            kind: "render_ui",
            variableName: "roSummary",
            templateName: roTplName,
            title: "Read-Only Summary",
            waitForInput: true,
            stateBindings: [
              { key: "summaryText", valueTemplate: "READONLY_GATE_OK" },
            ],
          },
        },
      ],
      [{ source_node_id: roStartId, target_node_id: roNodeId }],
    );

    const roRunId = await startRunFromWorkflowPage(page, roWfId);
    console.log("Started Test 1 (read-only UI review gate) run:", roRunId);
    waitForRunStatus(roRunId, (r) => r.status === "awaiting_review");

    await page.reload({ waitUntil: "networkidle" });
    await page.getByText("Read-Only Dashboard").last().waitFor({ timeout: 10000 });
    const approveBtn = page.getByRole("button", { name: /Approve & Continue/i });
    await approveBtn.waitFor({ state: "visible", timeout: 10000 });
    console.log(
      "PASS: Test 1 — Approve & Continue is visible for read-only UI artifact (user NOT trapped)",
    );

    await approveBtn.click();
    const roDone = waitForRunStatus(roRunId, (r) => r.status === "completed");
    console.log(
      "PASS: Test 1 — Read-only UI review gate run completed:",
      roDone.status,
    );

    // ------------------------------------------------------------------
    // TEST 2: Loop-body render_ui (waitForInput: true) reject mid-loop (iteration 1)
    // ------------------------------------------------------------------
    const loopWfId = randomUUID();
    const loopStartId = randomUUID();
    const loopNodeId = randomUUID();
    const gateNodeId = randomUUID();
    created.workflowIds.push(loopWfId);
    insertWorkflow(
      loopWfId,
      `QA Loop Reject Mid-Loop ${Date.now()}`,
      [
        {
          id: loopStartId,
          type: "manual_trigger",
          name: "Start",
          position: { x: 0, y: 0 },
          data: { kind: "manual_trigger", variableName: "trigger" },
        },
        {
          id: loopNodeId,
          type: "loop",
          name: "Loop 2 Items",
          position: { x: 250, y: 0 },
          data: {
            kind: "loop",
            variableName: "loopRes",
            mode: "count",
            count: 2,
            maxIterations: 5,
          },
        },
        {
          id: gateNodeId,
          type: "render_ui",
          name: "Loop Gate",
          position: { x: 500, y: 0 },
          data: {
            kind: "render_ui",
            variableName: "gateOut",
            templateName: gateTplName,
            title: "Loop Reject Gate",
            waitForInput: true,
            stateBindings: [{ key: "itemLabel", valueTemplate: "{{item}}" }],
          },
        },
      ],
      [
        { source_node_id: loopStartId, target_node_id: loopNodeId },
        {
          source_node_id: loopNodeId,
          target_node_id: gateNodeId,
          source_handle: "body",
        },
      ],
    );

    const loopRunId = await startRunFromWorkflowPage(page, loopWfId);
    console.log("Started Test 2 (loop reject mid-loop) run:", loopRunId);
    const iter0 = waitForRunStatus(
      loopRunId,
      (r) =>
        r.status === "awaiting_review" && r.node_states?.[gateNodeId]?.gateId,
    );
    const gateId0 = iter0.node_states[gateNodeId].gateId;

    await page.reload({ waitUntil: "networkidle" });
    await page.getByText("Loop Reject Gate").last().waitFor({ timeout: 10000 });
    const genericApproveCount = await page
      .getByRole("button", { name: /Approve & Continue/i })
      .count();
    if (genericApproveCount !== 0) {
      throw new Error(
        "Expected generic Approve & Continue to be hidden for interactive UI gate",
      );
    }
    await page.locator("input:visible").last().fill("iter-0-pass");
    await page
      .getByRole("button", { name: "Submit Iteration Input" })
      .last()
      .click();

    const iter1 = waitForRunStatus(
      loopRunId,
      (r) =>
        r.status === "awaiting_review" &&
        r.node_states?.[gateNodeId]?.gateId &&
        r.node_states[gateNodeId].gateId !== gateId0,
    );
    console.log(
      "PASS: Test 2 — Iteration 1 paused with new gateId:",
      iter1.node_states[gateNodeId].gateId,
    );

    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Reject & Stop/i }).click();
    const failed = waitForRunStatus(loopRunId, (r) => r.status === "failed");
    if (!String(failed.error_message || "").includes("Rejected by reviewer")) {
      throw new Error(
        `Expected 'Rejected by reviewer', got: ${failed.error_message}`,
      );
    }
    console.log(
      "PASS: Test 2 — Loop rejected mid-loop cleanly:",
      failed.error_message,
    );

    // Health assertions
    if (consoleErrors.length > 0) {
      console.error("CONSOLE ERRORS:", consoleErrors);
      throw new Error(`Found ${consoleErrors.length} console errors`);
    }
    if (consoleWarnings.length > 0) {
      console.error("CONSOLE WARNINGS:", consoleWarnings);
      throw new Error(
        `Found ${consoleWarnings.length} relevant console warnings`,
      );
    }
    if (badResponses.length > 0) {
      console.error("BAD RESPONSES:", badResponses);
      throw new Error(`Found ${badResponses.length} HTTP >= 400 responses`);
    }
    console.log(
      "PASS: Browser health clean (0 console errors, 0 relevant warnings, 0 HTTP >= 400)",
    );
  } finally {
    await browser.close();
    for (const wfId of created.workflowIds) {
      psql(`DELETE FROM workflow_run WHERE workflow_id = ${sqlLit(wfId)};`);
      psql(`DELETE FROM workflow_edge WHERE workflow_id = ${sqlLit(wfId)};`);
      psql(`DELETE FROM workflow_node WHERE workflow_id = ${sqlLit(wfId)};`);
      psql(`DELETE FROM workflow WHERE id = ${sqlLit(wfId)};`);
    }
    for (const tplId of created.templateIds) {
      psql(`DELETE FROM ui_template WHERE id = ${sqlLit(tplId)};`);
    }
    console.log("Cleaned up temporary QA fixtures.");
  }
})();
