# Coze Trace Extraction Enhancement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Improve Coze workflow trace generation so node logs can include real per-node status, output/error, and runtime when those details are exposed in local DOM or sanitized network evidence.

**Architecture:** Add a DOM detail collector that clicks canvas nodes and saves parsed detail panel evidence, plus a network trace extractor that recursively recognizes node execution records in sanitized response bodies. Update the normalizer to merge network, detail panel, and canvas evidence with conservative precedence and precise `missing_fields`.

**Tech Stack:** TypeScript, Node.js 20+, Playwright, fs-extra, Vitest, existing MCP stdio server.

---

## File Structure

- Create `src/coze/detail-panel.ts`
  - Owns node discovery, node clicking, detail panel text capture, and detail panel parsing.
  - Exports `ExtractedNodeDetail`, `parseNodeDetailText`, and `extractNodeDetailPanels`.

- Create `src/trace/network-extractor.ts`
  - Owns recursive extraction of node-like execution records from sanitized `network.jsonl` rows.
  - Exports `NetworkNodeEvidence` and `extractNetworkNodeEvidence`.

- Modify `src/coze/runner.ts`
  - Calls `extractNodeDetailPanels` after canvas node extraction.
  - Writes `node-detail-panels.json`.
  - Appends detail collector warnings.

- Modify `src/trace/normalizer.ts`
  - Reads `node-detail-panels.json`.
  - Calls `extractNetworkNodeEvidence` instead of only accepting flat `node_title` rows.
  - Merges evidence by node id, title, and order.
  - Emits precise `missing_fields`.

- Modify `src/coze/extractor.ts`
  - Add optional `node_id` to `ExtractedNodePanel` and populate it from `[data-node-id]`.

- Modify `tests/coze-capture.test.ts`
  - Add detail panel parser tests.
  - Add fake Playwright page test for clicking each node.
  - Update canvas extraction expectation to include `node_id`.

- Create `tests/network-extractor.test.ts`
  - Tests recursive shape extraction, aliases, and unrelated object rejection.

- Modify `tests/normalizer.test.ts`
  - Add merge precedence and missing-fields tests.

---

### Task 1: Add Network Node Evidence Extractor

**Files:**
- Create: `src/trace/network-extractor.ts`
- Test: `tests/network-extractor.test.ts`

- [ ] **Step 1: Write failing tests for recursive network extraction**

Create `tests/network-extractor.test.ts` with this content:

```ts
import { describe, expect, it } from "vitest";
import { extractNetworkNodeEvidence } from "../src/trace/network-extractor.js";

describe("extractNetworkNodeEvidence", () => {
  it("extracts nested node execution records with aliases", () => {
    const rows = [
      {
        id: "1",
        response_body_excerpt_sanitized: {
          code: 0,
          data: {
            traces: [
              {
                nodeId: "node-123",
                nodeName: "联网搜索",
                execute_status: "Success",
                inputs: { query: "天气" },
                outputs: { answer: "晴" },
                time_cost: 1.25
              },
              {
                node_id: "node-456",
                title: "插件调用",
                state: "Failed",
                error_info: { message: "missing query", code: "BadRequest" },
                duration_ms: 3200
              }
            ]
          }
        }
      }
    ];

    const evidence = extractNetworkNodeEvidence(rows);

    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toMatchObject({
      node_id: "node-123",
      node_title: "联网搜索",
      status: "Success",
      input: { query: "天气" },
      output: { answer: "晴" },
      cost_ms: 1250,
      evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized.data.traces[0]"
    });
    expect(evidence[1]).toMatchObject({
      node_id: "node-456",
      node_title: "插件调用",
      status: "Failed",
      error: { message: "missing query", code: "BadRequest" },
      cost_ms: 3200,
      evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized.data.traces[1]"
    });
  });

  it("rejects unrelated objects without execution signals", () => {
    const evidence = extractNetworkNodeEvidence([
      {
        response_body_excerpt_sanitized: {
          code: 0,
          data: {
            workflow_id: "7633828267021221930",
            workflow_name: "chat_with_search_v2_1_128",
            creator: { id: "1", name: "Demo" }
          }
        }
      }
    ]);

    expect(evidence).toEqual([]);
  });

  it("extracts records from execute_result containers", () => {
    const evidence = extractNetworkNodeEvidence([
      {
        response_body_excerpt_sanitized: {
          data: {
            execute_result: {
              node_key: "node-key-1",
              name: "意图识别",
              run_status: "failed",
              input_data: "input text",
              output_data: "",
              err: "model timeout",
              elapsed_ms: 4500
            }
          }
        }
      }
    ]);

    expect(evidence).toEqual([
      expect.objectContaining({
        node_id: "node-key-1",
        node_title: "意图识别",
        status: "failed",
        input: "input text",
        output: "",
        error: { message: "model timeout", code: null },
        cost_ms: 4500
      })
    ]);
  });
});
```

- [ ] **Step 2: Run the new test and verify it fails**

Run:

```bash
pnpm vitest run tests/network-extractor.test.ts --reporter=verbose
```

Expected: FAIL because `src/trace/network-extractor.ts` does not exist yet.

- [ ] **Step 3: Implement the network extractor**

Create `src/trace/network-extractor.ts` with this content:

```ts
import { sanitizeObject } from "./sanitizer.js";

export interface NetworkNodeEvidence {
  node_id: string | null;
  node_title: string;
  status: unknown;
  input: unknown;
  output: unknown;
  error: { message: string; code: string | null } | null;
  cost_ms: number | null;
  evidence_ref: string;
  order: number;
}

type NetworkRow = Record<string, unknown>;

type Candidate = {
  value: Record<string, unknown>;
  path: string;
};

const ID_KEYS = ["node_id", "nodeId", "node_key", "nodeKey", "span_id", "spanId"];
const TITLE_KEYS = ["node_title", "nodeTitle", "node_name", "nodeName", "name", "title"];
const STATUS_KEYS = ["status", "execute_status", "executeStatus", "run_status", "runStatus", "state"];
const INPUT_KEYS = ["input", "inputs", "input_data", "inputData", "input_value", "inputValue"];
const OUTPUT_KEYS = ["output", "outputs", "output_data", "outputData", "result", "response"];
const ERROR_KEYS = ["error", "err", "error_info", "errorInfo", "exception"];
const DURATION_KEYS = ["cost_ms", "costMs", "duration_ms", "durationMs", "elapsed_ms", "elapsedMs", "latency_ms", "latencyMs"];
const SECOND_DURATION_KEYS = ["time_cost", "timeCost", "cost", "duration", "elapsed", "latency"];

export function extractNetworkNodeEvidence(rows: NetworkRow[]): NetworkNodeEvidence[] {
  const evidence: NetworkNodeEvidence[] = [];

  for (const [rowIndex, row] of rows.entries()) {
    const root = row.response_body_excerpt_sanitized;
    for (const candidate of walkCandidates(root, `network.jsonl#${rowIndex}.response_body_excerpt_sanitized`)) {
      const parsed = toNodeEvidence(candidate, evidence.length);
      if (parsed) {
        evidence.push(parsed);
      }
    }
  }

  return evidence;
}

function* walkCandidates(value: unknown, path: string): Generator<Candidate> {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      yield* walkCandidates(item, `${path}[${index}]`);
    }
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  yield { value, path };

  for (const [key, nested] of Object.entries(value)) {
    if (isRecord(nested) || Array.isArray(nested)) {
      yield* walkCandidates(nested, `${path}.${key}`);
    }
  }
}

function toNodeEvidence(candidate: Candidate, order: number): NetworkNodeEvidence | null {
  const value = candidate.value;
  const nodeId = stringValue(firstValue(value, ID_KEYS));
  const nodeTitle = stringValue(firstValue(value, TITLE_KEYS));
  const status = firstValue(value, STATUS_KEYS);
  const input = firstValue(value, INPUT_KEYS);
  const output = firstValue(value, OUTPUT_KEYS);
  const error = normalizeError(firstValue(value, ERROR_KEYS));
  const costMs = normalizeDuration(firstValue(value, DURATION_KEYS), false) ?? normalizeDuration(firstValue(value, SECOND_DURATION_KEYS), true);

  const hasIdentity = Boolean(nodeId || nodeTitle);
  const hasExecutionSignal = status != null || input != null || output != null || error != null || costMs != null;
  if (!hasIdentity || !hasExecutionSignal) {
    return null;
  }

  return {
    node_id: nodeId,
    node_title: nodeTitle ?? nodeId ?? "Unknown Node",
    status,
    input: sanitizeObject(input),
    output: sanitizeObject(output),
    error,
    cost_ms: costMs,
    evidence_ref: candidate.path,
    order
  };
}

function firstValue(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in record) {
      return record[key];
    }
  }
  return null;
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function normalizeError(value: unknown): { message: string; code: string | null } | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") return { message: value, code: null };
  if (isRecord(value)) {
    const message = stringValue(value.message) ?? stringValue(value.msg) ?? stringValue(value.error_message) ?? JSON.stringify(sanitizeObject(value));
    return { message, code: stringValue(value.code) };
  }
  return { message: String(value), code: null };
}

function normalizeDuration(value: unknown, seconds: boolean): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(seconds && value < 1000 ? value * 1000 : value);
  }
  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  const match = trimmed.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;

  const lower = trimmed.toLowerCase();
  if (seconds || lower.includes("s") || lower.includes("秒")) {
    if (!lower.includes("ms") && !lower.includes("毫秒")) {
      return Math.round(amount * 1000);
    }
  }
  return Math.round(amount);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
```

- [ ] **Step 4: Run the network extractor tests and verify they pass**

Run:

```bash
pnpm vitest run tests/network-extractor.test.ts --reporter=verbose
```

Expected: PASS, 3 tests pass.

- [ ] **Step 5: Commit Task 1 changes**

Only commit if the user has explicitly requested commits in this session. Otherwise skip the commit and leave changes unstaged.

If committing is authorized, run:

```bash
git add src/trace/network-extractor.ts tests/network-extractor.test.ts
git commit -m "feat: extract coze node evidence from network"
```

---

### Task 2: Add DOM Detail Panel Parser and Collector

**Files:**
- Create: `src/coze/detail-panel.ts`
- Modify: `tests/coze-capture.test.ts`

- [ ] **Step 1: Add failing parser and collector tests**

Append these imports to the top import block in `tests/coze-capture.test.ts`:

```ts
import { extractNodeDetailPanels, parseNodeDetailText } from "../src/coze/detail-panel.js";
```

Append these tests before `describe("runner helpers", () => {`:

```ts
describe("parseNodeDetailText", () => {
  it("extracts Chinese status, input, output, error, and millisecond duration", () => {
    const detail = parseNodeDetailText("意图识别\n状态\n成功\n输入\nquery: 天气\n输出\nintent: weather\n耗时\n1234 ms", "意图识别", "node-1", 0);

    expect(detail).toMatchObject({
      node_id: "node-1",
      node_title: "意图识别",
      status: "成功",
      input_summary: "query: 天气",
      output_summary: "intent: weather",
      error_message: null,
      cost_ms: 1234,
      evidence_ref: "node-detail-panels.json#0"
    });
  });

  it("extracts English error and second duration", () => {
    const detail = parseNodeDetailText("Plugin A\nStatus\nFailed\nInput\nquery\nError\ntimeout\nDuration\n1.5s", "Plugin A", "node-2", 1);

    expect(detail).toMatchObject({
      node_id: "node-2",
      node_title: "Plugin A",
      status: "Failed",
      input_summary: "query",
      output_summary: null,
      error_message: "timeout",
      cost_ms: 1500,
      evidence_ref: "node-detail-panels.json#1"
    });
  });
});

describe("extractNodeDetailPanels", () => {
  it("clicks discovered canvas nodes and captures parsed details", async () => {
    const clicked: string[] = [];
    const nodes = [
      { id: "node-1", text: "意图识别", x: 10, y: 10 },
      { id: "node-2", text: "插件调用", x: 200, y: 10 }
    ];
    let active = "node-1";

    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "状态\n成功\n输入\nquery\n输出\nanswer\n耗时\n20 ms" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return nodes.map((node) => ({
            innerText: node.text,
            textContent: node.text,
            getAttribute: (name: string) => (name === "data-node-id" ? node.id : null),
            getBoundingClientRect: () => ({ x: node.x, y: node.y, width: 100, height: 50 })
          }));
        }
        if (selector.includes("aside") || selector.includes("[class*='panel']")) {
          return [
            {
              innerText: `${active}\n状态\n成功\n输入\nquery\n输出\nanswer\n耗时\n20 ms`,
              textContent: `${active}\n状态\n成功\n输入\nquery\n输出\nanswer\n耗时\n20 ms`
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: (input?: unknown) => unknown, input?: unknown) => callback(input),
      locator: (selector: string) => ({
        nth: (index: number) => ({
          click: async () => {
            if (selector === "[data-node-id]") {
              active = nodes[index].id;
              clicked.push(nodes[index].id);
            }
          }
        })
      }),
      waitForTimeout: async () => undefined
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(clicked).toEqual(["node-1", "node-2"]);
      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(2);
      expect(result.nodes[0]).toMatchObject({ node_id: "node-1", status: "成功", output_summary: "answer", cost_ms: 20 });
      expect(result.nodes[1]).toMatchObject({ node_id: "node-2", status: "成功", output_summary: "answer", cost_ms: 20 });
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });
});
```

- [ ] **Step 2: Run the capture tests and verify they fail**

Run:

```bash
pnpm vitest run tests/coze-capture.test.ts --reporter=verbose
```

Expected: FAIL because `src/coze/detail-panel.ts` does not exist yet.

- [ ] **Step 3: Implement the detail panel module**

Create `src/coze/detail-panel.ts` with this content:

```ts
import type { Page } from "playwright";
import { DURATION_PANEL_LABELS, ERROR_PANEL_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, STATUS_LABELS } from "../browser/selectors.js";
import { sanitizeText } from "../trace/sanitizer.js";

export interface ExtractedNodeDetail {
  node_id: string | null;
  node_title: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error_message: string | null;
  cost_ms: number | null;
  panel_text: string;
  evidence_ref: string;
  order: number;
}

interface CanvasNodeTarget {
  node_id: string | null;
  node_title: string;
  selector: string;
  index: number;
}

export function parseNodeDetailText(text: string, fallbackTitle: string, nodeId: string | null, order: number): ExtractedNodeDetail {
  const sanitized = sanitizeText(text, 12000) ?? "";
  const lines = sanitized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const nodeTitle = fallbackTitle || lines[0] || "Unknown Node";

  return {
    node_id: nodeId,
    node_title: nodeTitle,
    status: findStatus(lines),
    input_summary: findBlock(lines, INPUT_PANEL_LABELS),
    output_summary: findBlock(lines, OUTPUT_PANEL_LABELS),
    error_message: findBlock(lines, ERROR_PANEL_LABELS),
    cost_ms: findDuration(lines),
    panel_text: sanitized,
    evidence_ref: `node-detail-panels.json#${order}`,
    order
  };
}

export async function extractNodeDetailPanels(page: Page): Promise<{ nodes: ExtractedNodeDetail[]; warnings: string[] }> {
  const warnings: string[] = [];
  const targets = await discoverCanvasTargets(page);
  const nodes: ExtractedNodeDetail[] = [];

  for (const [order, target] of targets.entries()) {
    try {
      await page.locator(target.selector).nth(target.index).click({ timeout: 2000 });
      await page.waitForTimeout(250);
      const panelText = await captureDetailText(page);
      nodes.push(parseNodeDetailText(panelText, target.node_title, target.node_id, order));
    } catch (error) {
      warnings.push(`未能采集节点详情: ${target.node_title} (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  return { nodes, warnings };
}

async function discoverCanvasTargets(page: Page): Promise<CanvasNodeTarget[]> {
  return page.evaluate(() => {
    const selectors = ["[data-node-id]", ".react-flow__node", ".workflow-node", ".node"];
    const textOf = (element: Element): string => ((element as HTMLElement).innerText ?? element.textContent ?? "").trim();
    const firstLine = (text: string): string => text.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "Unknown Node";

    for (const selector of selectors) {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((element, index) => {
          const rect = element.getBoundingClientRect();
          const text = textOf(element);
          return {
            node_id: element.getAttribute("data-node-id") ?? element.getAttribute("data-testid") ?? null,
            node_title: firstLine(text),
            selector,
            index,
            x: rect.x,
            y: rect.y
          };
        })
        .filter((node) => node.node_title !== "Unknown Node")
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .map(({ x, y, ...node }) => node);

      if (nodes.length > 0) {
        return nodes;
      }
    }

    return [];
  });
}

async function captureDetailText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const selectors = [
      "aside",
      "[role='dialog']",
      "[class*='panel']",
      "[class*='drawer']",
      "[class*='detail']",
      "[class*='config']"
    ];

    const texts = selectors.flatMap((selector) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((element) => (element.innerText ?? element.textContent ?? "").trim())
        .filter(Boolean)
    );

    const longest = texts.sort((a, b) => b.length - a.length)[0];
    return longest ?? (document.body.innerText ?? "");
  });
}

function findStatus(lines: string[]): string {
  const explicit = findBlock(lines, ["状态", "Status"]);
  if (explicit) return explicit;
  return STATUS_LABELS.find((label) => lines.some((line) => line.includes(label))) ?? "unknown";
}

function findBlock(lines: string[], labels: string[]): string | null {
  for (const [index, line] of lines.entries()) {
    const matched = labels.some((label) => line === label || line.startsWith(`${label}:`) || line.startsWith(`${label}：`));
    if (!matched) continue;

    const inline = line.match(/^[^:：]+[:：]\s*(.+)$/)?.[1]?.trim();
    if (inline) return inline;

    const collected: string[] = [];
    for (const next of lines.slice(index + 1)) {
      if (isAnyLabel(next)) break;
      collected.push(next);
      if (collected.join("\n").length > 2000) break;
    }
    return collected.length > 0 ? collected.join("\n") : null;
  }
  return null;
}

function isAnyLabel(line: string): boolean {
  return [...INPUT_PANEL_LABELS, ...OUTPUT_PANEL_LABELS, ...ERROR_PANEL_LABELS, ...DURATION_PANEL_LABELS, "状态", "Status"].some(
    (label) => line === label || line.startsWith(`${label}:`) || line.startsWith(`${label}：`)
  );
}

function findDuration(lines: string[]): number | null {
  const line = lines.find((item) => DURATION_PANEL_LABELS.some((label) => item.includes(label))) ?? null;
  if (!line) return null;

  const inline = line.match(/(\d+(?:\.\d+)?)\s*(ms|毫秒|s|秒)?/i);
  if (!inline) {
    const index = lines.indexOf(line);
    const next = lines[index + 1]?.match(/(\d+(?:\.\d+)?)\s*(ms|毫秒|s|秒)?/i);
    return next ? toMs(Number(next[1]), next[2]) : null;
  }

  return toMs(Number(inline[1]), inline[2]);
}

function toMs(value: number, unit: string | undefined): number | null {
  if (!Number.isFinite(value)) return null;
  const normalizedUnit = unit?.toLowerCase();
  if (normalizedUnit === "s" || normalizedUnit === "秒") return Math.round(value * 1000);
  return Math.round(value);
}
```

- [ ] **Step 4: Run the capture tests and fix compile issues only if needed**

Run:

```bash
pnpm vitest run tests/coze-capture.test.ts --reporter=verbose
```

Expected: PASS. If TypeScript reports the fake `click` signature is incompatible at runtime, adjust the fake locator in the test so `click` accepts an optional argument:

```ts
click: async (_options?: unknown) => {
  if (selector === "[data-node-id]") {
    active = nodes[index].id;
    clicked.push(nodes[index].id);
  }
}
```

- [ ] **Step 5: Commit Task 2 changes**

Only commit if explicitly authorized. If committing is authorized, run:

```bash
git add src/coze/detail-panel.ts tests/coze-capture.test.ts
git commit -m "feat: capture coze node detail panels"
```

---

### Task 3: Preserve Canvas Node IDs

**Files:**
- Modify: `src/coze/extractor.ts`
- Modify: `tests/coze-capture.test.ts`

- [ ] **Step 1: Add failing assertion for canvas node ids**

In `tests/coze-capture.test.ts`, inside the test `extracts every workflow canvas node marked with data-node-id`, after the existing title expectation, add:

```ts
expect(result.nodes.map((node) => node.node_id)).toEqual(["100001", "189880", "190287", "900001"]);
```

- [ ] **Step 2: Run the focused test and verify it fails**

Run:

```bash
pnpm vitest run tests/coze-capture.test.ts -t "extracts every workflow canvas node marked with data-node-id" --reporter=verbose
```

Expected: FAIL because `ExtractedNodePanel` does not expose `node_id` yet.

- [ ] **Step 3: Update canvas extractor types and mapping**

Modify `src/coze/extractor.ts`.

Change the interface to:

```ts
export interface ExtractedNodePanel {
  node_id: string | null;
  node_title: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error_message: string | null;
  cost_ms: number | null;
  evidence_ref: string;
}
```

In `extractNodePanelsFromText`, add `node_id: null` to the returned node:

```ts
{
  node_id: null,
  node_title: firstNodeTitle,
  status,
  input_summary: findValue(INPUT_PANEL_LABELS),
  output_summary: findValue(OUTPUT_PANEL_LABELS),
  error_message: findValue(ERROR_PANEL_LABELS),
  cost_ms: findCostMs(lines),
  evidence_ref: "node-panels.json#0"
}
```

In the `canvasNodes` map inside `extractNodePanels`, add `node_id`:

```ts
return {
  node_id: element.getAttribute("data-node-id"),
  node_title: firstLine(text),
  status: STATUS_LABELS.find((label) => text.includes(label)) ?? "unknown",
  input_summary: findValue(lines, INPUT_PANEL_LABELS),
  output_summary: findValue(lines, OUTPUT_PANEL_LABELS),
  error_message: findValue(lines, ERROR_PANEL_LABELS),
  cost_ms: findCostMs(lines),
  evidence_ref: `node-panels.json#${order}`,
  order,
  x: rect.x,
  y: rect.y
};
```

- [ ] **Step 4: Run the focused test and verify it passes**

Run:

```bash
pnpm vitest run tests/coze-capture.test.ts -t "extracts every workflow canvas node marked with data-node-id" --reporter=verbose
```

Expected: PASS.

- [ ] **Step 5: Commit Task 3 changes**

Only commit if explicitly authorized. If committing is authorized, run:

```bash
git add src/coze/extractor.ts tests/coze-capture.test.ts
git commit -m "feat: preserve coze canvas node ids"
```

---

### Task 4: Save Detail Panel Evidence During Runs

**Files:**
- Modify: `src/coze/runner.ts`
- Test: `tests/coze-capture.test.ts`

- [ ] **Step 1: Add failing runner-level expectation**

In `tests/coze-capture.test.ts`, add this import near the existing imports:

```ts
import { runWorkflowDebug } from "../src/coze/runner.js";
```

This test is not easy to add without mocking `openPage`, so use the existing collector tests from Task 2 as coverage for click behavior. For this task, rely on the TypeScript build and existing runner tests after modifying `runner.ts`.

- [ ] **Step 2: Modify runner to write detail panels**

In `src/coze/runner.ts`, add this import:

```ts
import { extractNodeDetailPanels } from "./detail-panel.js";
```

After the existing `const panelData = await extractNodePanels(page);` block, replace lines that push warnings and write `node-panels.json` with:

```ts
  const panelData = await extractNodePanels(page);
  warnings.push(...panelData.warnings);
  await writePrettyJson(path.join(artifactsDir, "node-panels.json"), panelData.nodes);

  const detailPanelData = await extractNodeDetailPanels(page);
  warnings.push(...detailPanelData.warnings);
  await writePrettyJson(path.join(artifactsDir, "node-detail-panels.json"), detailPanelData.nodes);
```

Keep the summary based on `panelData.nodes` so existing behavior remains stable:

```ts
  const summary = {
    node_count: panelData.nodes.length,
    failed_node_count: panelData.nodes.filter((node) => /failed|失败/i.test(node.status)).length,
    warning_count: warnings.length
  };
```

- [ ] **Step 3: Run capture tests**

Run:

```bash
pnpm vitest run tests/coze-capture.test.ts --reporter=verbose
```

Expected: PASS.

- [ ] **Step 4: Run TypeScript build**

Run:

```bash
pnpm build
```

Expected: exit 0.

- [ ] **Step 5: Commit Task 4 changes**

Only commit if explicitly authorized. If committing is authorized, run:

```bash
git add src/coze/runner.ts
git commit -m "feat: save coze node detail evidence"
```

---

### Task 5: Merge Network, Detail, and Canvas Evidence in Normalizer

**Files:**
- Modify: `src/trace/normalizer.ts`
- Modify: `tests/normalizer.test.ts`

- [ ] **Step 1: Add failing normalizer merge test**

Append this test to `tests/normalizer.test.ts` inside the existing `describe("normalizeRawRun", () => { ... })` block:

```ts
  it("prefers network execution evidence and fills gaps from detail panels", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_merge",
      trace_id: "trace_local_merge",
      workflow_url: "https://www.coze.cn/workflow/merge",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:05.000Z"
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        id: "1",
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              {
                nodeId: "node-1",
                nodeName: "意图识别",
                execute_status: "Success",
                outputs: { intent: "weather" },
                duration_ms: 800
              }
            ]
          }
        }
      })}\n`,
      "utf8"
    );

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_id: "node-1",
        node_title: "意图识别",
        status: "成功",
        input_summary: "query: 天气",
        output_summary: "intent from dom",
        error_message: null,
        cost_ms: 900,
        panel_text: "意图识别\n状态\n成功\n输入\nquery: 天气\n输出\nintent from dom\n耗时\n900 ms",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      }
    ]);

    await fs.writeJson(path.join(dir, "node-panels.json"), [
      {
        node_id: "node-1",
        node_title: "意图识别",
        status: "unknown",
        input_summary: "输入",
        output_summary: "输出",
        error_message: null,
        cost_ms: null,
        evidence_ref: "node-panels.json#0"
      }
    ]);

    await fs.writeJson(path.join(dir, "dom-summary.json"), { title: "Merge Workflow" });
    await fs.writeFile(path.join(dir, "visible_text.txt"), "", "utf8");

    const trace = await normalizeRawRun(dir, false);
    const log = trace.node_logs[0];

    expect(log).toMatchObject({
      node_title: "意图识别",
      status: "success",
      input_summary: "query: 天气",
      output_summary: '{"intent":"weather"}',
      cost_ms: 800
    });
    expect(log?.evidence_refs).toContain("network.jsonl#0.response_body_excerpt_sanitized.data.traces[0]");
    expect(log?.evidence_refs).toContain("node-detail-panels.json#0");
    expect(trace.missing_fields).not.toContain("node_logs.status");
    expect(trace.missing_fields).not.toContain("node_logs.cost_ms");
    expect(trace.missing_fields).not.toContain("node_logs.output_summary");
  });
```

- [ ] **Step 2: Run normalizer tests and verify the new test fails**

Run:

```bash
pnpm vitest run tests/normalizer.test.ts --reporter=verbose
```

Expected: FAIL because the normalizer does not read `node-detail-panels.json` or recursive network evidence yet.

- [ ] **Step 3: Refactor normalizer record type and imports**

In `src/trace/normalizer.ts`, add:

```ts
import { extractNetworkNodeEvidence, type NetworkNodeEvidence } from "./network-extractor.js";
```

Change `NormalizedNodeRecord` to include `node_id` and evidence quality:

```ts
interface NormalizedNodeRecord {
  span_id: string;
  node_id: string | null;
  node_title: string;
  node_type: string;
  status: "success" | "failed" | "skipped" | "running" | "unknown";
  input_summary: string | null;
  output_summary: string | null;
  error: { message: string; code: string | null } | null;
  cost_ms: number | null;
  evidence_refs: string[];
  order: number;
  source_rank: number;
}
```

- [ ] **Step 4: Replace network loop with extractor-based merge helpers**

Inside `normalizeRawRun`, after reading `panelRows`, add:

```ts
  const detailRows = await fs.readJson(path.join(runDir, "node-detail-panels.json")).catch(() => []);
```

Replace the existing `for (const [order, row] of networkRows.entries()) { ... }` loop with:

```ts
  for (const evidence of extractNetworkNodeEvidence(networkRows)) {
    mergeNode(nodeMap, fromNetworkEvidence(evidence));
  }
```

Add these helper functions below `normalizeRawRun`:

```ts
function fromNetworkEvidence(evidence: NetworkNodeEvidence): NormalizedNodeRecord {
  const nodeTitle = evidence.node_title;
  return {
    span_id: createSpanId(nodeTitle, evidence.order, evidence.node_id),
    node_id: evidence.node_id,
    node_title: nodeTitle,
    node_type: inferNodeType(nodeTitle),
    status: normalizeStatus(evidence.status),
    input_summary: summarizeValue(evidence.input),
    output_summary: summarizeValue(evidence.output),
    error: evidence.error,
    cost_ms: evidence.cost_ms,
    evidence_refs: [evidence.evidence_ref],
    order: evidence.order,
    source_rank: 3
  };
}

function mergeNode(nodeMap: Map<string, NormalizedNodeRecord>, incoming: NormalizedNodeRecord): void {
  const key = findMergeKey(nodeMap, incoming);
  const existing = key ? nodeMap.get(key) : null;
  const targetKey = key ?? incoming.span_id;

  if (!existing) {
    nodeMap.set(targetKey, incoming);
    return;
  }

  nodeMap.set(targetKey, {
    ...existing,
    node_id: existing.node_id ?? incoming.node_id,
    node_title: existing.node_title !== "Unknown Node" ? existing.node_title : incoming.node_title,
    node_type: existing.node_type !== "unknown" ? existing.node_type : incoming.node_type,
    status: chooseStatus(existing, incoming),
    input_summary: chooseValue(existing.input_summary, incoming.input_summary, existing.source_rank, incoming.source_rank),
    output_summary: chooseValue(existing.output_summary, incoming.output_summary, existing.source_rank, incoming.source_rank),
    error: chooseValue(existing.error, incoming.error, existing.source_rank, incoming.source_rank),
    cost_ms: chooseValue(existing.cost_ms, incoming.cost_ms, existing.source_rank, incoming.source_rank),
    evidence_refs: [...new Set([...existing.evidence_refs, ...incoming.evidence_refs])],
    order: Math.min(existing.order, incoming.order),
    source_rank: Math.max(existing.source_rank, incoming.source_rank)
  });
}

function findMergeKey(nodeMap: Map<string, NormalizedNodeRecord>, incoming: NormalizedNodeRecord): string | null {
  for (const [key, existing] of nodeMap.entries()) {
    if (incoming.node_id && existing.node_id === incoming.node_id) return key;
    if (normalizeTitle(existing.node_title) === normalizeTitle(incoming.node_title)) return key;
  }
  return null;
}

function chooseStatus(existing: NormalizedNodeRecord, incoming: NormalizedNodeRecord): NormalizedNodeRecord["status"] {
  if (incoming.status === "unknown") return existing.status;
  if (existing.status === "unknown") return incoming.status;
  return incoming.source_rank >= existing.source_rank ? incoming.status : existing.status;
}

function chooseValue<T>(existing: T | null, incoming: T | null, existingRank: number, incomingRank: number): T | null {
  if (incoming == null || incoming === "") return existing;
  if (existing == null || existing === "") return incoming;
  return incomingRank >= existingRank ? incoming : existing;
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}
```

- [ ] **Step 5: Merge detail and canvas rows using the same helper**

Replace the existing `for (const [order, panel] of panelRows.entries()) { ... }` block with two loops:

```ts
  for (const [order, detail] of detailRows.entries()) {
    const nodeTitle = String(detail.node_title ?? `Node ${order + 1}`);
    mergeNode(nodeMap, {
      span_id: createSpanId(nodeTitle, order, typeof detail.node_id === "string" ? detail.node_id : null),
      node_id: typeof detail.node_id === "string" ? detail.node_id : null,
      node_title: nodeTitle,
      node_type: inferNodeType(nodeTitle),
      status: normalizeStatus(detail.status),
      input_summary: sanitizeText(detail.input_summary),
      output_summary: sanitizeText(detail.output_summary),
      error: detail.error_message ? { message: sanitizeText(detail.error_message) ?? "", code: null } : null,
      cost_ms: typeof detail.cost_ms === "number" ? detail.cost_ms : null,
      evidence_refs: [detail.evidence_ref ?? `node-detail-panels.json#${order}`],
      order,
      source_rank: 2
    });
  }

  for (const [order, panel] of panelRows.entries()) {
    const nodeTitle = String(panel.node_title ?? `Node ${order + 1}`);
    mergeNode(nodeMap, {
      span_id: createSpanId(nodeTitle, order, typeof panel.node_id === "string" ? panel.node_id : null),
      node_id: typeof panel.node_id === "string" ? panel.node_id : null,
      node_title: nodeTitle,
      node_type: inferNodeType(nodeTitle),
      status: normalizeStatus(panel.status),
      input_summary: sanitizeText(panel.input_summary),
      output_summary: sanitizeText(panel.output_summary),
      error: panel.error_message ? { message: sanitizeText(panel.error_message) ?? "", code: null } : null,
      cost_ms: typeof panel.cost_ms === "number" ? panel.cost_ms : null,
      evidence_refs: [panel.evidence_ref ?? `node-panels.json#${order}`],
      order,
      source_rank: 1
    });
  }
```

In the visible text fallback record, add:

```ts
node_id: null,
source_rank: 0,
```

- [ ] **Step 6: Add precise missing fields**

After `const nodes = [...nodeMap.values()].sort((a, b) => a.order - b.order);`, add:

```ts
  if (nodes.length > 0 && nodes.every((node) => node.source_rank < 2)) {
    missingFields.push("node_logs.structured");
  }
  if (nodes.length > 0 && nodes.every((node) => node.status === "unknown")) {
    missingFields.push("node_logs.status");
  }
  if (nodes.length > 0 && nodes.every((node) => node.cost_ms == null)) {
    missingFields.push("node_logs.cost_ms");
  }
  if (nodes.length > 0 && nodes.every((node) => !node.output_summary)) {
    missingFields.push("node_logs.output_summary");
  }
```

Keep the existing call tree missing field logic.

- [ ] **Step 7: Run normalizer tests**

Run:

```bash
pnpm vitest run tests/normalizer.test.ts --reporter=verbose
```

Expected: PASS.

- [ ] **Step 8: Commit Task 5 changes**

Only commit if explicitly authorized. If committing is authorized, run:

```bash
git add src/trace/normalizer.ts tests/normalizer.test.ts
git commit -m "feat: merge structured coze trace evidence"
```

---

### Task 6: Full Test and Build Verification

**Files:**
- No source files unless verification reveals a compile or test failure.

- [ ] **Step 1: Run the complete test suite**

Run:

```bash
pnpm test
```

Expected: PASS. If the live Coze test fails because local login state is unavailable, run the non-live focused suite instead:

```bash
pnpm vitest run tests/analyzer.test.ts tests/browser-session.test.ts tests/coze-capture.test.ts tests/foundation.test.ts tests/mcp.test.ts tests/normalizer.test.ts tests/sanitizer.test.ts tests/skill-builder.test.ts tests/network-extractor.test.ts --reporter=verbose
```

Expected: PASS.

- [ ] **Step 2: Run the TypeScript build**

Run:

```bash
pnpm build
```

Expected: exit 0.

- [ ] **Step 3: Verify no credentials appear in test output or committed fixtures**

Run:

```bash
grep -R "Authorization\|access_token\|refresh_token\|x-csrf-token\|Cookie:" tests src docs/superpowers/specs/2026-04-28-coze-trace-extraction-design.md docs/superpowers/plans/2026-04-29-coze-trace-extraction-enhancement.md
```

Expected: Either no output or only references to redaction/security terms in docs/tests, never real credential values.

- [ ] **Step 4: Commit verification-related fixes if any**

Only commit if explicitly authorized and if Step 1 or Step 2 required source/test fixes. If committing is authorized, run:

```bash
git add src tests docs/superpowers/plans/2026-04-29-coze-trace-extraction-enhancement.md
git commit -m "test: verify coze trace extraction enhancement"
```

---

### Task 7: Live Workflow Verification

**Files:**
- No source files unless live verification reveals a bug that needs a new TDD task.

- [ ] **Step 1: Build before live run**

Run:

```bash
pnpm build
```

Expected: exit 0.

- [ ] **Step 2: Run the live workflow debug and extract trace**

Run:

```bash
node --input-type=module -e "import { runCozeWorkflowDebugTool, extractCozeTraceTool } from './dist/mcp/tools.js'; import { resetBrowserSession } from './dist/browser/session.js'; const workflowUrl = 'https://www.coze.cn/work_flow?space_id=7497063762571837481&workflow_id=7633828267021221930&bot_id=7633828271830368292'; try { const run = await runCozeWorkflowDebugTool({ workflow_url: workflowUrl, headed: true, capture_network: true, capture_screenshots: true, max_wait_ms: 120000 }); const extracted = await extractCozeTraceTool({ run_id: run.run_id, include_raw_evidence: false }); const logs = extracted.trace.node_logs; console.log(JSON.stringify({ run, trace_id: extracted.trace_id, trace_path_hint: extracted.message, node_count: logs.length, known_status_count: logs.filter((node) => node.status !== 'unknown').length, non_null_duration_count: logs.filter((node) => node.cost_ms != null).length, non_null_output_count: logs.filter((node) => Boolean(node.output_summary)).length, failed_node_count: extracted.trace.diagnostics.failed_node_ids.length, missing_fields: extracted.missing_fields }, null, 2)); } finally { await resetBrowserSession(); }"
```

Expected: command exits 0 and prints a valid JSON summary. If the browser opens a login page, manually log in in the persistent browser and rerun this step.

- [ ] **Step 3: Verify the trace file parses and contains node logs**

Use the `trace_id` from Step 2 and run:

```bash
node --input-type=module -e "import fs from 'node:fs'; const traceId = process.argv[1]; const p = `/Users/eason/.coze-debug-mcp/traces/${traceId}.json`; const trace = JSON.parse(fs.readFileSync(p, 'utf8')); console.log(JSON.stringify({ path: p, trace_id: trace.trace_id, node_count: trace.node_logs.length, known_status_count: trace.node_logs.filter((node) => node.status !== 'unknown').length, non_null_duration_count: trace.node_logs.filter((node) => node.cost_ms != null).length, non_null_output_count: trace.node_logs.filter((node) => Boolean(node.output_summary)).length, missing_fields: trace.missing_fields }, null, 2));" TRACE_ID_FROM_STEP_2
```

Expected: node count is greater than 0. Known status, duration, and output counts should improve if Coze exposes those fields in local evidence. Remaining gaps must be listed in `missing_fields`.

- [ ] **Step 4: Report evidence-based result**

Report:

```text
Trace path: /Users/eason/.coze-debug-mcp/traces/<trace_id>.json
Raw evidence: /Users/eason/.coze-debug-mcp/raw/<run_id>
Node count: <n>
Known status count: <n>
Non-null duration count: <n>
Non-null output count: <n>
Failed node count: <n>
Missing fields: <list>
```

Do not claim the issue is fixed unless Step 2 and Step 3 prove improved or explicitly complete extraction.

---

## Self-Review

- Spec coverage: The plan covers DOM detail collection, recursive network evidence extraction, normalizer merge precedence, security constraints, tests, and live verification.
- Placeholder scan: No `TBD`, `TODO`, or undefined implementation placeholders remain. Task 4 explicitly notes why no runner mock test is added and uses build/capture coverage instead.
- Type consistency: `ExtractedNodeDetail`, `NetworkNodeEvidence`, and `NormalizedNodeRecord` property names match across tasks. `node-detail-panels.json`, `network.jsonl`, and `node-panels.json` evidence refs are consistent.
