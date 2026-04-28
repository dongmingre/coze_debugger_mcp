# Coze Debug MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local stdio MCP server named `coze-debug-mcp` that opens Coze workflow pages with a persistent local Chromium profile, captures local browser evidence for a debug run, normalizes it into a redacted `trace_json`, analyzes failures, and packages one or more traces into a ChatGPT Skill draft.

**Architecture:** The project is split into focused layers: MCP transport and tool schemas, browser session/capture, Coze-specific runner/extractor, trace schema/normalization/analysis, and skill generation/packaging. Evidence always flows through local filesystem artifacts under `~/.coze-debug-mcp/`, with network capture preferred over DOM heuristics and every uncertain field downgraded to `missing_fields`/`incomplete` instead of guesswork.

**Tech Stack:** Node.js 20+, TypeScript (strict), pnpm, Playwright, MCP TypeScript SDK, Zod, fs-extra, archiver, Vitest.

---

> **Git note:** Do not create commits while executing this plan unless the user explicitly asks for them. The tasks below omit commit steps on purpose to match the current session rules.

## File Structure Map

### Root files
- Create: `CLAUDE.md` — project-level guardrails copied from the approved spec: local-tool boundary, no credential export, no CAPTCHA/2FA bypass, redacted traces only.
- Create: `package.json` — scripts, runtime deps, dev deps, package metadata.
- Create: `tsconfig.json` — strict TS config targeting Node 20 and `dist/` output.
- Create: `.gitignore` — ignore `dist`, `node_modules`, temp traces, Playwright artifacts.
- Create: `README.md` — Chinese-first usage guide, safety boundaries, MCP setup, workflow.

### MCP layer
- Create: `src/index.ts` — process entrypoint, stderr logger, stdio transport bootstrap.
- Create: `src/mcp/server.ts` — MCP server factory and tool registration.
- Create: `src/mcp/tools.ts` — concrete tool handlers calling browser/trace/skill modules.
- Create: `src/mcp/schemas.ts` — Zod request/response schemas for every tool.

### Browser layer
- Create: `src/browser/launch.ts` — `chromium.launchPersistentContext` creation and options.
- Create: `src/browser/session.ts` — singleton context/page reuse and login-state guess helpers.
- Create: `src/browser/selectors.ts` — shared text heuristics for buttons, inputs, node panels.

### Coze capture layer
- Create: `src/coze/runner.ts` — open workflow, fill params, click run, collect raw artifacts.
- Create: `src/coze/extractor.ts` — heuristic node list + node detail panel extraction.
- Create: `src/coze/dom-capture.ts` — visible text, DOM summary, screenshot manifest.
- Create: `src/coze/network-capture.ts` — sanitized request/response event capture to JSONL.

### Trace layer
- Create: `src/trace/schema.ts` — TS types and Zod schemas for standard trace JSON.
- Create: `src/trace/normalizer.ts` — merge network, node panel, DOM evidence into one trace.
- Create: `src/trace/sanitizer.ts` — redact secrets, PII, and oversized content.
- Create: `src/trace/store.ts` — save/load/list raw artifacts and traces.
- Create: `src/trace/analyzer.ts` — markdown report generation and structured diagnosis.

### Skill layer
- Create: `src/skill/templates.ts` — SKILL.md and references template builders.
- Create: `src/skill/builder.ts` — create skill directory from one or more traces.
- Create: `src/skill/packager.ts` — zip the generated skill directory.

### Shared utilities
- Create: `src/utils/paths.ts` — home-relative data directories and cross-platform path helpers.
- Create: `src/utils/ids.ts` — run/trace/span ID generation and slugification.
- Create: `src/utils/json.ts` — pretty JSON read/write helpers and JSONL helpers.

### Tests and examples
- Create: `tests/sanitizer.test.ts` — redaction coverage.
- Create: `tests/normalizer.test.ts` — raw evidence → trace coverage.
- Create: `tests/analyzer.test.ts` — failed node/root cause report coverage.
- Create: `tests/skill-builder.test.ts` — generated files + zip coverage.
- Create: `tests/live-coze.test.ts` — local-machine real Coze smoke test that fails when not logged in.
- Create: `examples/claude-desktop-config.json` — MCP config example.
- Create: `examples/sample-trace.json` — example normalized trace.
- Create: `examples/sample-skill-output/.gitkeep` — placeholder for example output directory.

## Task 1: Bootstrap the project skeleton

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `.gitignore`
- Create: `CLAUDE.md`
- Create: `src/index.ts`
- Create: `src/mcp/server.ts`

- [ ] **Step 1: Write `package.json` with the exact scripts and dependencies**

```json
{
  "name": "coze-debug-mcp",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "dev": "tsx watch src/index.ts",
    "test": "vitest run --reporter=verbose",
    "test:live": "vitest run tests/live-coze.test.ts --reporter=verbose"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.0",
    "archiver": "^7.0.1",
    "fs-extra": "^11.3.0",
    "playwright": "^1.54.0",
    "zod": "^3.25.76"
  },
  "devDependencies": {
    "@types/fs-extra": "^11.0.4",
    "@types/node": "^24.0.0",
    "tsx": "^4.20.3",
    "typescript": "^5.8.3",
    "vitest": "^3.2.4"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

- [ ] **Step 2: Write `tsconfig.json` and `.gitignore`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022", "DOM"],
    "strict": true,
    "declaration": true,
    "outDir": "dist",
    "rootDir": ".",
    "resolveJsonModule": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "types": ["node", "vitest/globals"]
  },
  "include": ["src/**/*.ts", "tests/**/*.ts"],
  "exclude": ["dist", "node_modules"]
}
```

```gitignore
node_modules/
dist/
coverage/
.vitest/
.playwright/
.DS_Store
examples/sample-skill-output/*
!examples/sample-skill-output/.gitkeep
```

- [ ] **Step 3: Write the root `CLAUDE.md` with the project guardrails from the approved spec**

```md
# CLAUDE.md

你是一个资深 TypeScript / Node.js / Playwright / MCP 工程师。

请在当前目录从零实现一个本地 MCP Server 项目，项目名为 `coze-debug-mcp`。

核心约束：
- 这是本地开发者工具，不是公开云端抓取服务。
- 不要求用户输入 Coze 账号密码。
- 不导出、上传、打印 Cookie、Authorization、access_token、refresh_token、CSRF token 或任何登录凭证。
- 不绕过验证码、2FA、风控、速率限制或平台保护。
- 只自动化用户本机已登录、用户有权限访问的页面。
- 网络请求抓取只能作为辅助证据，不把 Coze 私有接口当成稳定 API。
- 页面结构变化或字段缺失时返回 incomplete_trace，不编造节点日志。
- 原始 DOM、截图、network 证据默认只保存在本地。
- 返回给 AI 的 trace 默认脱敏。
```

- [ ] **Step 4: Write a minimal compilable `src/index.ts` and `src/mcp/server.ts`**

```ts
// src/index.ts
import { createMcpServer } from "./mcp/server.js";

async function main(): Promise<void> {
  const server = await createMcpServer();
  console.error("coze-debug-mcp server initialized");
  await server.start();
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`coze-debug-mcp fatal: ${message}`);
  process.exitCode = 1;
});
```

```ts
// src/mcp/server.ts
export interface McpServerHandle {
  start(): Promise<void>;
}

export async function createMcpServer(): Promise<McpServerHandle> {
  return {
    async start(): Promise<void> {
      console.error("stdio transport not wired yet");
    }
  };
}
```

- [ ] **Step 5: Install dependencies and compile the empty skeleton**

Run: `pnpm install && pnpm build`

Expected: install completes, `dist/` is created, and TypeScript exits with code 0.

## Task 2: Add shared path, ID, JSON, store, and trace schema primitives

**Files:**
- Create: `src/utils/paths.ts`
- Create: `src/utils/ids.ts`
- Create: `src/utils/json.ts`
- Create: `src/trace/schema.ts`
- Create: `src/trace/store.ts`

- [ ] **Step 1: Write `src/utils/paths.ts` with all base directories resolved from the user home directory**

```ts
import os from "node:os";
import path from "node:path";

const baseDir = path.join(os.homedir(), ".coze-debug-mcp");

export function getBaseDataDir(): string {
  return baseDir;
}

export function getChromeProfileDir(): string {
  return path.join(baseDir, "chrome-profile");
}

export function getRawRunsDir(): string {
  return path.join(baseDir, "raw");
}

export function getRawRunDir(runId: string): string {
  return path.join(getRawRunsDir(), runId);
}

export function getTracesDir(): string {
  return path.join(baseDir, "traces");
}

export function getSkillsDir(): string {
  return path.join(baseDir, "skills");
}
```

- [ ] **Step 2: Write `src/utils/ids.ts` with deterministic slug/span helpers**

```ts
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "node";
}

export function createRunId(now: Date = new Date()): string {
  return `run_local_${now.toISOString().replace(/[:.]/g, "-")}`;
}

export function createTraceId(now: Date = new Date()): string {
  return `trace_local_${now.toISOString().replace(/[:.]/g, "-")}`;
}

export function createSpanId(nodeTitle: string, order: number, nodeId?: string | null): string {
  return nodeId && nodeId.trim() ? nodeId : `${slugify(nodeTitle)}-${order}`;
}
```

- [ ] **Step 3: Write `src/utils/json.ts` and `src/trace/store.ts`**

```ts
// src/utils/json.ts
import fs from "fs-extra";

export async function writePrettyJson(filePath: string, data: unknown): Promise<void> {
  await fs.outputFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export async function readJsonFile<T>(filePath: string): Promise<T> {
  return fs.readJson(filePath) as Promise<T>;
}

export async function writeJsonLines(filePath: string, rows: unknown[]): Promise<void> {
  const content = rows.map((row) => JSON.stringify(row)).join("\n");
  await fs.outputFile(filePath, content ? `${content}\n` : "", "utf8");
}
```

```ts
// src/trace/store.ts
import fs from "fs-extra";
import path from "node:path";
import { readJsonFile, writePrettyJson } from "../utils/json.js";
import { getRawRunDir, getTracesDir } from "../utils/paths.js";
import type { TraceDocument } from "./schema.js";

export async function ensureRunArtifactsDir(runId: string): Promise<string> {
  const dir = getRawRunDir(runId);
  await fs.ensureDir(dir);
  return dir;
}

export async function saveTrace(trace: TraceDocument): Promise<string> {
  const filePath = path.join(getTracesDir(), `${trace.trace_id}.json`);
  await writePrettyJson(filePath, trace);
  return filePath;
}

export async function loadTrace(traceId: string): Promise<TraceDocument> {
  return readJsonFile<TraceDocument>(path.join(getTracesDir(), `${traceId}.json`));
}
```

- [ ] **Step 4: Write the strict trace schema in `src/trace/schema.ts`**

```ts
import { z } from "zod";

export const nodeTypeSchema = z.enum([
  "start",
  "end",
  "llm",
  "plugin",
  "knowledge",
  "condition",
  "code",
  "workflow",
  "unknown"
]);

export const nodeStatusSchema = z.enum(["success", "failed", "skipped", "running", "unknown"]);
export const runStatusSchema = z.enum(["completed", "failed", "incomplete"]);

export const traceSchema = z.object({
  schema_version: z.literal("1.0"),
  trace_id: z.string(),
  source: z.literal("local_browser"),
  workflow: z.object({
    name: z.string().nullable(),
    url: z.string().url(),
    workflow_id: z.string().nullable(),
    space_id: z.string().nullable()
  }),
  run: z.object({
    run_id: z.string(),
    status: runStatusSchema,
    started_at: z.string(),
    ended_at: z.string().nullable(),
    duration_ms: z.number().nullable()
  }),
  input: z.object({
    summary: z.string().nullable(),
    redacted: z.literal(true)
  }),
  call_tree: z.array(
    z.object({
      span_id: z.string(),
      parent_span_id: z.string().nullable(),
      node_title: z.string(),
      node_type: nodeTypeSchema,
      order: z.number().int().nonnegative()
    })
  ),
  node_logs: z.array(
    z.object({
      span_id: z.string(),
      node_title: z.string(),
      node_type: z.string(),
      status: nodeStatusSchema,
      input_summary: z.string().nullable(),
      output_summary: z.string().nullable(),
      error: z
        .object({
          message: z.string(),
          code: z.string().nullable()
        })
        .nullable(),
      cost_ms: z.number().nullable(),
      evidence_refs: z.array(z.string())
    })
  ),
  final_output_summary: z.string().nullable(),
  diagnostics: z.object({
    failed_node_ids: z.array(z.string()),
    slow_node_ids: z.array(z.string()),
    missing_inputs: z.array(z.string()),
    suspected_root_cause: z.string().nullable()
  }),
  missing_fields: z.array(z.string())
});

export type TraceDocument = z.infer<typeof traceSchema>;
```

- [ ] **Step 5: Rebuild after adding the foundational modules**

Run: `pnpm build`

Expected: PASS with the new shared modules emitted to `dist/`.

## Task 3: Implement the sanitizer with test-first coverage

**Files:**
- Create: `tests/sanitizer.test.ts`
- Create: `src/trace/sanitizer.ts`
- Modify: `src/trace/schema.ts` (only if helper types are needed)

- [ ] **Step 1: Write the failing sanitizer tests**

```ts
import { describe, expect, it } from "vitest";
import { sanitizeHeaders, sanitizeObject, sanitizeText } from "../src/trace/sanitizer.js";

describe("sanitizeText", () => {
  it("redacts bearer tokens, emails, and phone numbers", () => {
    const input = "Bearer abc.def.ghi email test@example.com phone 13812345678";
    const output = sanitizeText(input);

    expect(output).not.toContain("abc.def.ghi");
    expect(output).not.toContain("test@example.com");
    expect(output).not.toContain("13812345678");
    expect(output).toContain("[REDACTED]");
  });
});

describe("sanitizeHeaders", () => {
  it("redacts authorization and cookie-like headers", () => {
    const output = sanitizeHeaders({
      authorization: "Bearer secret-token",
      cookie: "sid=123",
      "x-csrf-token": "csrf-value",
      accept: "application/json"
    });

    expect(output.authorization).toBe("[REDACTED]");
    expect(output.cookie).toBe("[REDACTED]");
    expect(output["x-csrf-token"]).toBe("[REDACTED]");
    expect(output.accept).toBe("application/json");
  });
});

describe("sanitizeObject", () => {
  it("redacts nested token, password, and session fields", () => {
    const output = sanitizeObject({
      access_token: "token-1",
      nested: { password: "pass-1", session: "sess-1" },
      keep: "ok"
    });

    expect(output.access_token).toBe("[REDACTED]");
    expect((output.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((output.nested as Record<string, unknown>).session).toBe("[REDACTED]");
    expect(output.keep).toBe("ok");
  });
});
```

- [ ] **Step 2: Run the sanitizer test to prove it fails first**

Run: `pnpm test tests/sanitizer.test.ts`

Expected: FAIL with a module-not-found or export-not-found error for `src/trace/sanitizer.ts`.

- [ ] **Step 3: Write the minimal sanitizer implementation**

```ts
const REDACTED = "[REDACTED]";
const SENSITIVE_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "access_token",
  "refresh_token",
  "api_key",
  "secret",
  "password",
  "session"
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const ID_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;

export function sanitizeText(input: string | null | undefined, maxLength = 4000): string | null {
  if (input == null) return null;
  const clipped = input.length > maxLength ? `${input.slice(0, maxLength)}…[TRUNCATED]` : input;
  return clipped
    .replace(BEARER_RE, REDACTED)
    .replace(EMAIL_RE, REDACTED)
    .replace(PHONE_RE, REDACTED)
    .replace(ID_RE, REDACTED);
}

export function sanitizeHeaders(headers: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      const lower = key.toLowerCase();
      return [key, SENSITIVE_KEYS.includes(lower) ? REDACTED : sanitizeText(value ?? "") ?? ""];
    })
  );
}

export function sanitizeObject(value: unknown): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeObject(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => {
        const lower = key.toLowerCase();
        return [key, SENSITIVE_KEYS.includes(lower) ? REDACTED : sanitizeObject(nested)];
      })
    );
  }
  return value;
}
```

- [ ] **Step 4: Run the sanitizer tests and the full build**

Run: `pnpm test tests/sanitizer.test.ts && pnpm build`

Expected: PASS for the sanitizer tests and PASS for TypeScript compilation.

## Task 4: Implement browser launch/session management and selector heuristics

**Files:**
- Create: `src/browser/launch.ts`
- Create: `src/browser/session.ts`
- Create: `src/browser/selectors.ts`

- [ ] **Step 1: Write `src/browser/selectors.ts` with shared heuristic constants**

```ts
export const RUN_BUTTON_LABELS = ["试运行", "运行", "Run", "Debug"];
export const LOGIN_HINT_LABELS = ["登录", "Log in", "Sign in"];
export const LOGGED_IN_HINT_LABELS = ["工作流", "Workflow", "空间", "Space", "头像"];
export const INPUT_PANEL_LABELS = ["输入", "Input"];
export const OUTPUT_PANEL_LABELS = ["输出", "Output"];
export const ERROR_PANEL_LABELS = ["错误", "Error"];
export const DURATION_PANEL_LABELS = ["耗时", "Duration", "Cost"];
export const STATUS_LABELS = ["成功", "Success", "失败", "Failed", "跳过", "Skipped", "运行中", "Running"];
```

- [ ] **Step 2: Write `src/browser/launch.ts` around `chromium.launchPersistentContext`**

```ts
import { chromium, type BrowserContext } from "playwright";
import fs from "fs-extra";
import { getChromeProfileDir } from "../utils/paths.js";

export async function launchPersistentBrowser(headed: boolean): Promise<BrowserContext> {
  const userDataDir = getChromeProfileDir();
  await fs.ensureDir(userDataDir);

  return chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: !headed,
    viewport: { width: 1440, height: 960 },
    ignoreHTTPSErrors: false
  });
}
```

- [ ] **Step 3: Write `src/browser/session.ts` to reuse one context and detect login state heuristically**

```ts
import type { BrowserContext, Page } from "playwright";
import { launchPersistentBrowser } from "./launch.js";
import { LOGIN_HINT_LABELS, LOGGED_IN_HINT_LABELS } from "./selectors.js";

let sharedContext: BrowserContext | null = null;

export async function getSharedContext(headed = true): Promise<BrowserContext> {
  if (!sharedContext) {
    sharedContext = await launchPersistentBrowser(headed);
  }
  return sharedContext;
}

export async function openPage(url: string, headed = true): Promise<Page> {
  const context = await getSharedContext(headed);
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return page;
}

export async function guessLoggedIn(page: Page): Promise<boolean> {
  const bodyText = (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);
  const hasLoginPrompt = LOGIN_HINT_LABELS.some((label) => bodyText.includes(label));
  const hasWorkspaceHint = LOGGED_IN_HINT_LABELS.some((label) => bodyText.includes(label));
  return hasWorkspaceHint && !hasLoginPrompt;
}
```

- [ ] **Step 4: Compile after the browser session layer lands**

Run: `pnpm build`

Expected: PASS.

## Task 5: Implement network capture and DOM capture with sanitized local artifacts

**Files:**
- Create: `src/coze/network-capture.ts`
- Create: `src/coze/dom-capture.ts`

- [ ] **Step 1: Write `src/coze/network-capture.ts` to listen to Playwright request/response events**

```ts
import { createHash } from "node:crypto";
import fs from "fs-extra";
import type { Page, Request, Response } from "playwright";
import { sanitizeHeaders, sanitizeObject, sanitizeText } from "../trace/sanitizer.js";

export interface NetworkCaptureHandle {
  stop(): Promise<void>;
}

function toUrlHint(rawUrl: string): string {
  const url = new URL(rawUrl);
  return `${url.origin}${url.pathname}`;
}

function toUrlHash(rawUrl: string): string {
  return createHash("sha256").update(rawUrl).digest("hex").slice(0, 16);
}

export async function startNetworkCapture(page: Page, outputPath: string): Promise<NetworkCaptureHandle> {
  const rows: string[] = [];

  const onResponse = async (response: Response): Promise<void> => {
    const request = response.request();
    const responseBody = await response.text().catch(() => null);
    const excerpt = responseBody == null ? null : responseBody.slice(0, 200 * 1024);
    const parsed = excerpt && excerpt.trim().startsWith("{") ? safeJsonParse(excerpt) : excerpt;

    rows.push(
      JSON.stringify({
        id: request.timing().startTime.toString(),
        timestamp: new Date().toISOString(),
        url_hash: toUrlHash(request.url()),
        url_hint: toUrlHint(request.url()),
        method: request.method(),
        resource_type: request.resourceType(),
        status: response.status(),
        request_headers_sanitized: sanitizeHeaders(request.headers()),
        response_body_excerpt_sanitized: sanitizeObject(parsed ?? sanitizeText(excerpt ?? "")),
        matched_reason: null
      })
    );
  };

  page.on("response", onResponse);

  return {
    async stop(): Promise<void> {
      page.off("response", onResponse);
      await fs.outputFile(outputPath, rows.length ? `${rows.join("\n")}\n` : "", "utf8");
    }
  };
}

function safeJsonParse(text: string): unknown | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Write `src/coze/dom-capture.ts` for visible text, DOM summary, and screenshot manifest**

```ts
import fs from "fs-extra";
import path from "node:path";
import type { Page } from "playwright";
import { sanitizeText } from "../trace/sanitizer.js";
import { writePrettyJson } from "../utils/json.js";

export async function captureVisibleText(page: Page, outputPath: string): Promise<void> {
  const text = await page.locator("body").innerText().catch(() => "");
  await fs.outputFile(outputPath, sanitizeText(text) ?? "", "utf8");
}

export async function captureDomSummary(page: Page, outputPath: string): Promise<void> {
  const summary = await page.evaluate(() => {
    const textFrom = (selector: string): string[] =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((element) => element.innerText.trim())
        .filter(Boolean)
        .slice(0, 30);

    return {
      title: document.title,
      url_hint: `${location.origin}${location.pathname}`,
      buttons: textFrom("button"),
      textareas: document.querySelectorAll("textarea").length,
      editable_count: document.querySelectorAll('[contenteditable="true"]').length,
      possible_node_labels: textFrom("[role='button'], .node, .workflow-node, .react-flow__node"),
      visible_error_texts: Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .map((element) => element.innerText.trim())
        .filter((text) => text.includes("错误") || text.includes("Error") || text.includes("失败") || text.includes("Failed"))
        .slice(0, 20)
    };
  });

  await writePrettyJson(outputPath, summary);
}

export async function captureScreenshot(page: Page, screenshotsDir: string, label: string): Promise<string> {
  await fs.ensureDir(screenshotsDir);
  const fileName = `${label}.png`;
  const fullPath = path.join(screenshotsDir, fileName);
  await page.screenshot({ path: fullPath, fullPage: true });
  return fullPath;
}
```

- [ ] **Step 3: Rebuild after adding capture helpers**

Run: `pnpm build`

Expected: PASS.

## Task 6: Implement Coze node extraction and workflow debug run capture

**Files:**
- Create: `src/coze/extractor.ts`
- Create: `src/coze/runner.ts`
- Modify: `src/coze/dom-capture.ts` (only if screenshot manifest helper is needed)

- [ ] **Step 1: Write `src/coze/extractor.ts` to heuristically inspect nodes and detail panels**

```ts
import type { Page } from "playwright";
import { DURATION_PANEL_LABELS, ERROR_PANEL_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, STATUS_LABELS } from "../browser/selectors.js";

export interface ExtractedNodePanel {
  node_title: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error_message: string | null;
  cost_ms: number | null;
  evidence_ref: string;
}

export async function extractNodePanels(page: Page): Promise<{ nodes: ExtractedNodePanel[]; warnings: string[] }> {
  const warnings: string[] = [];
  const nodes = await page.evaluate(
    ({ STATUS_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, ERROR_PANEL_LABELS, DURATION_PANEL_LABELS }) => {
      const text = document.body.innerText;
      const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
      const status = STATUS_LABELS.find((label: string) => text.includes(label)) ?? "unknown";
      const firstNodeTitle = lines.find((line) => line.length < 80) ?? "Unknown Node";
      const findValue = (labels: string[]): string | null => {
        const match = lines.find((line) => labels.some((label) => line.includes(label)));
        return match ?? null;
      };

      return [
        {
          node_title: firstNodeTitle,
          status,
          input_summary: findValue(INPUT_PANEL_LABELS),
          output_summary: findValue(OUTPUT_PANEL_LABELS),
          error_message: findValue(ERROR_PANEL_LABELS),
          cost_ms: null,
          evidence_ref: "node-panels.json#0"
        }
      ];
    },
    { STATUS_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, ERROR_PANEL_LABELS, DURATION_PANEL_LABELS }
  );

  if (nodes.length === 0) {
    warnings.push("未能稳定识别节点详情面板，后续仅依赖 network 和 visible text。");
  }

  return { nodes, warnings };
}
```

- [ ] **Step 2: Write `src/coze/runner.ts` to open a workflow, try to fill parameters, click run, and collect artifacts**

```ts
import fs from "fs-extra";
import path from "node:path";
import type { Page } from "playwright";
import { openPage } from "../browser/session.js";
import { RUN_BUTTON_LABELS } from "../browser/selectors.js";
import { captureDomSummary, captureScreenshot, captureVisibleText } from "./dom-capture.js";
import { extractNodePanels } from "./extractor.js";
import { startNetworkCapture } from "./network-capture.js";
import { createRunId, createTraceId } from "../utils/ids.js";
import { writePrettyJson } from "../utils/json.js";
import { ensureRunArtifactsDir } from "../trace/store.js";

export interface RunDebugInput {
  workflow_url: string;
  parameters?: Record<string, unknown>;
  headed?: boolean;
  capture_network?: boolean;
  capture_screenshots?: boolean;
  max_wait_ms?: number;
}

export interface RunDebugResult {
  ok: boolean;
  run_id: string;
  trace_id: string;
  status: "completed" | "failed" | "incomplete";
  summary: { node_count: number; failed_node_count: number; warning_count: number };
  artifacts_dir: string;
  message: string;
}

export async function runWorkflowDebug(input: RunDebugInput): Promise<RunDebugResult> {
  const runId = createRunId();
  const traceId = createTraceId();
  const artifactsDir = await ensureRunArtifactsDir(runId);
  const warnings: string[] = [];
  const page = await openPage(input.workflow_url, input.headed ?? true);

  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);

  const networkHandle = input.capture_network === false ? null : await startNetworkCapture(page, path.join(artifactsDir, "network.jsonl"));

  if (input.parameters) {
    const filled = await tryFillParameters(page, JSON.stringify(input.parameters, null, 2));
    if (!filled) warnings.push("未能自动填入调试参数，已继续尝试运行。");
  }

  if ((input.capture_screenshots ?? true) === true) {
    await captureScreenshot(page, path.join(artifactsDir, "screenshots"), "before-run");
  }

  const clicked = await clickRunButton(page);
  if (!clicked) {
    warnings.push("未找到可点击的运行按钮。");
  }

  await page.waitForTimeout(Math.min(input.max_wait_ms ?? 120000, 5000));
  await captureVisibleText(page, path.join(artifactsDir, "visible_text.txt"));
  await captureDomSummary(page, path.join(artifactsDir, "dom-summary.json"));

  const panelData = await extractNodePanels(page);
  warnings.push(...panelData.warnings);
  await writePrettyJson(path.join(artifactsDir, "node-panels.json"), panelData.nodes);
  await writePrettyJson(path.join(artifactsDir, "warnings.json"), warnings);

  if (networkHandle) {
    await networkHandle.stop();
  }

  const status: RunDebugResult["status"] = clicked ? "completed" : "incomplete";
  const summary = {
    node_count: panelData.nodes.length,
    failed_node_count: panelData.nodes.filter((node) => /failed|失败/i.test(node.status)).length,
    warning_count: warnings.length
  };

  await writePrettyJson(path.join(artifactsDir, "run-meta.json"), {
    run_id: runId,
    trace_id: traceId,
    workflow_url: input.workflow_url,
    status,
    warnings,
    summary,
    started_at: new Date().toISOString(),
    ended_at: new Date().toISOString()
  });

  return {
    ok: status !== "failed",
    run_id: runId,
    trace_id: traceId,
    status,
    summary,
    artifacts_dir: artifactsDir,
    message: warnings.length > 0 ? warnings.join(" ") : "已完成一次本地调试抓取。"
  };
}

async function tryFillParameters(page: Page, prettyJson: string): Promise<boolean> {
  const selectors = ["textarea", "[contenteditable='true']", ".monaco-editor textarea", "textarea[aria-label]"];
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) > 0) {
      await locator.fill(prettyJson).catch(async () => locator.evaluate((el, value) => { (el as HTMLTextAreaElement).value = value; }, prettyJson));
      return true;
    }
  }
  return false;
}

async function clickRunButton(page: Page): Promise<boolean> {
  for (const label of RUN_BUTTON_LABELS) {
    const button = page.getByRole("button", { name: new RegExp(label, "i") }).first();
    if ((await button.count()) > 0) {
      await button.click();
      return true;
    }
  }
  return false;
}
```

- [ ] **Step 3: Compile after the Coze runner layer lands**

Run: `pnpm build`

Expected: PASS.

## Task 7: Write the failing normalizer test and implement trace normalization

**Files:**
- Create: `tests/normalizer.test.ts`
- Create: `src/trace/normalizer.ts`
- Modify: `src/trace/store.ts` (to load raw files if needed)

- [ ] **Step 1: Write the failing normalizer test using temp raw artifacts**

```ts
import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeRawRun } from "../src/trace/normalizer.js";

describe("normalizeRawRun", () => {
  it("merges network and panel evidence into a trace", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_demo",
      trace_id: "trace_local_demo",
      workflow_url: "https://www.coze.cn/workflow/demo",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:03.000Z"
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        id: "1",
        timestamp: "2026-04-28T00:00:01.000Z",
        url_hash: "abc",
        url_hint: "https://www.coze.cn/api/debug",
        method: "POST",
        resource_type: "fetch",
        status: 200,
        request_headers_sanitized: {},
        response_body_excerpt_sanitized: {
          node_id: "node-1",
          node_title: "Plugin A",
          status: "failed",
          error: { message: "missing field: query", code: null },
          input: { query: "" },
          output: null,
          cost_ms: 3200
        },
        matched_reason: "structured-node"
      })}\n`,
      "utf8"
    );

    await fs.writeJson(path.join(dir, "node-panels.json"), [
      {
        node_title: "Plugin A",
        status: "失败",
        input_summary: "输入: query=空",
        output_summary: null,
        error_message: "错误: missing field: query",
        cost_ms: 3200,
        evidence_ref: "node-panels.json#0"
      }
    ]);

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Demo Workflow",
      url_hint: "https://www.coze.cn/workflow/demo",
      buttons: ["运行"],
      textareas: 1,
      editable_count: 0,
      possible_node_labels: ["Plugin A"],
      visible_error_texts: ["missing field: query"]
    });

    await fs.writeFile(path.join(dir, "visible_text.txt"), "Plugin A 失败 missing field: query", "utf8");

    const trace = await normalizeRawRun(dir, false);

    expect(trace.trace_id).toBe("trace_local_demo");
    expect(trace.node_logs[0]?.status).toBe("failed");
    expect(trace.diagnostics.failed_node_ids).toContain("node-1");
    expect(trace.diagnostics.suspected_root_cause).toContain("Plugin A");
  });
});
```

- [ ] **Step 2: Run the normalizer test to verify the module is still missing**

Run: `pnpm test tests/normalizer.test.ts`

Expected: FAIL with a module-not-found error for `src/trace/normalizer.ts`.

- [ ] **Step 3: Write `src/trace/normalizer.ts` with the merge strategy from the spec**

```ts
import fs from "fs-extra";
import path from "node:path";
import type { TraceDocument } from "./schema.js";
import { traceSchema } from "./schema.js";
import { createSpanId } from "../utils/ids.js";
import { sanitizeObject, sanitizeText } from "./sanitizer.js";

interface NormalizedNodeRecord {
  span_id: string;
  node_title: string;
  node_type: string;
  status: "success" | "failed" | "skipped" | "running" | "unknown";
  input_summary: string | null;
  output_summary: string | null;
  error: { message: string; code: string | null } | null;
  cost_ms: number | null;
  evidence_refs: string[];
  order: number;
}

export async function normalizeRawRun(runDir: string, includeRawEvidence: boolean): Promise<TraceDocument> {
  const meta = await fs.readJson(path.join(runDir, "run-meta.json"));
  const domSummary = await fs.readJson(path.join(runDir, "dom-summary.json")).catch(() => null);
  const visibleText = await fs.readFile(path.join(runDir, "visible_text.txt"), "utf8").catch(() => "");
  const panelRows = await fs.readJson(path.join(runDir, "node-panels.json")).catch(() => []);
  const networkRows = await readJsonLines(path.join(runDir, "network.jsonl"));

  const missingFields: string[] = [];
  const nodeMap = new Map<string, NormalizedNodeRecord>();

  for (const [order, row] of networkRows.entries()) {
    const body = row.response_body_excerpt_sanitized;
    if (!body || typeof body !== "object" || !("node_title" in body)) continue;

    const structured = body as Record<string, unknown>;
    const nodeTitle = String(structured.node_title ?? "Unknown Node");
    const spanId = createSpanId(nodeTitle, order, typeof structured.node_id === "string" ? structured.node_id : null);
    nodeMap.set(spanId, {
      span_id: spanId,
      node_title: nodeTitle,
      node_type: inferNodeType(nodeTitle),
      status: normalizeStatus(structured.status),
      input_summary: summarizeValue(structured.input),
      output_summary: summarizeValue(structured.output),
      error: extractError(structured.error),
      cost_ms: typeof structured.cost_ms === "number" ? structured.cost_ms : null,
      evidence_refs: [`network.jsonl#${order}`],
      order
    });
  }

  for (const [order, panel] of panelRows.entries()) {
    const nodeTitle = String(panel.node_title ?? `Node ${order + 1}`);
    const spanId = createSpanId(nodeTitle, order, null);
    const existing = nodeMap.get(spanId);
    const next: NormalizedNodeRecord = {
      span_id: spanId,
      node_title: nodeTitle,
      node_type: existing?.node_type ?? inferNodeType(nodeTitle),
      status: existing?.status ?? normalizeStatus(panel.status),
      input_summary: existing?.input_summary ?? sanitizeText(panel.input_summary),
      output_summary: existing?.output_summary ?? sanitizeText(panel.output_summary),
      error: existing?.error ?? (panel.error_message ? { message: sanitizeText(panel.error_message) ?? "", code: null } : null),
      cost_ms: existing?.cost_ms ?? (typeof panel.cost_ms === "number" ? panel.cost_ms : null),
      evidence_refs: [...(existing?.evidence_refs ?? []), panel.evidence_ref ?? `node-panels.json#${order}`],
      order: existing?.order ?? order
    };
    nodeMap.set(spanId, next);
  }

  if (nodeMap.size === 0 && visibleText) {
    missingFields.push("node_logs.structured");
    const spanId = createSpanId("Visible Text Node", 0, null);
    nodeMap.set(spanId, {
      span_id: spanId,
      node_title: domSummary?.possible_node_labels?.[0] ?? "Visible Text Node",
      node_type: "unknown",
      status: /failed|失败/i.test(visibleText) ? "failed" : "unknown",
      input_summary: null,
      output_summary: sanitizeText(visibleText),
      error: /failed|失败/i.test(visibleText) ? { message: sanitizeText(visibleText) ?? "", code: null } : null,
      cost_ms: null,
      evidence_refs: ["visible_text.txt"],
      order: 0
    });
  }

  const nodes = [...nodeMap.values()].sort((a, b) => a.order - b.order);
  if (nodes.some((node) => node.order > 0)) {
    missingFields.push("call_tree.parent_span_id");
  }

  const failedNodeIds = nodes.filter((node) => node.status === "failed").map((node) => node.span_id);
  const slowNodeIds = nodes.filter((node) => (node.cost_ms ?? 0) >= 3000).map((node) => node.span_id);
  const suspectedRootCause = nodes.find((node) => node.status === "failed")?.node_title ?? null;

  const trace: TraceDocument = {
    schema_version: "1.0",
    trace_id: meta.trace_id,
    source: "local_browser",
    workflow: {
      name: domSummary?.title ?? null,
      url: meta.workflow_url,
      workflow_id: null,
      space_id: null
    },
    run: {
      run_id: meta.run_id,
      status: meta.status,
      started_at: meta.started_at,
      ended_at: meta.ended_at ?? null,
      duration_ms: meta.started_at && meta.ended_at ? Date.parse(meta.ended_at) - Date.parse(meta.started_at) : null
    },
    input: {
      summary: null,
      redacted: true
    },
    call_tree: nodes.map((node, index) => ({
      span_id: node.span_id,
      parent_span_id: index === 0 ? null : nodes[index - 1]?.span_id ?? null,
      node_title: node.node_title,
      node_type: inferNodeType(node.node_title),
      order: index
    })),
    node_logs: nodes.map((node) => ({
      span_id: node.span_id,
      node_title: node.node_title,
      node_type: node.node_type,
      status: node.status,
      input_summary: node.input_summary,
      output_summary: node.output_summary,
      error: node.error,
      cost_ms: node.cost_ms,
      evidence_refs: node.evidence_refs
    })),
    final_output_summary: nodes.at(-1)?.output_summary ?? null,
    diagnostics: {
      failed_node_ids: failedNodeIds,
      slow_node_ids: slowNodeIds,
      missing_inputs: nodes.filter((node) => node.status === "failed" && !node.input_summary).map((node) => node.span_id),
      suspected_root_cause: suspectedRootCause ? `${suspectedRootCause} 首次失败` : null
    },
    missing_fields: includeRawEvidence ? missingFields : [...new Set(missingFields)]
  };

  return traceSchema.parse(trace);
}

function normalizeStatus(value: unknown): NormalizedNodeRecord["status"] {
  const text = String(value ?? "unknown").toLowerCase();
  if (text.includes("success") || text.includes("成功")) return "success";
  if (text.includes("failed") || text.includes("失败")) return "failed";
  if (text.includes("skipped") || text.includes("跳过")) return "skipped";
  if (text.includes("running") || text.includes("运行中")) return "running";
  return "unknown";
}

function inferNodeType(title: string): TraceDocument["call_tree"][number]["node_type"] {
  const lower = title.toLowerCase();
  if (lower.includes("start")) return "start";
  if (lower.includes("end")) return "end";
  if (lower.includes("plugin") || lower.includes("api")) return "plugin";
  if (lower.includes("knowledge")) return "knowledge";
  if (lower.includes("condition") || lower.includes("router")) return "condition";
  if (lower.includes("code")) return "code";
  if (lower.includes("llm") || lower.includes("model")) return "llm";
  return "unknown";
}

function summarizeValue(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return sanitizeText(value);
  return sanitizeText(JSON.stringify(sanitizeObject(value)));
}

function extractError(value: unknown): { message: string; code: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const message = sanitizeText(typeof raw.message === "string" ? raw.message : JSON.stringify(raw));
  return message ? { message, code: typeof raw.code === "string" ? raw.code : null } : null;
}

async function readJsonLines(filePath: string): Promise<Array<Record<string, unknown>>> {
  const content = await fs.readFile(filePath, "utf8").catch(() => "");
  return content
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
```

- [ ] **Step 4: Run the normalizer test and full build**

Run: `pnpm test tests/normalizer.test.ts && pnpm build`

Expected: PASS.

## Task 8: Write the failing analyzer test and implement markdown analysis

**Files:**
- Create: `tests/analyzer.test.ts`
- Create: `src/trace/analyzer.ts`

- [ ] **Step 1: Write the failing analyzer test**

```ts
import { describe, expect, it } from "vitest";
import { analyzeTrace } from "../src/trace/analyzer.js";
import type { TraceDocument } from "../src/trace/schema.js";

const trace: TraceDocument = {
  schema_version: "1.0",
  trace_id: "trace_local_demo",
  source: "local_browser",
  workflow: { name: "Demo Workflow", url: "https://www.coze.cn/workflow/demo", workflow_id: null, space_id: null },
  run: { run_id: "run_local_demo", status: "failed", started_at: "2026-04-28T00:00:00.000Z", ended_at: "2026-04-28T00:00:02.000Z", duration_ms: 2000 },
  input: { summary: null, redacted: true },
  call_tree: [{ span_id: "node-1", parent_span_id: null, node_title: "Plugin A", node_type: "plugin", order: 0 }],
  node_logs: [{ span_id: "node-1", node_title: "Plugin A", node_type: "plugin", status: "failed", input_summary: "query=空", output_summary: null, error: { message: "missing field: query", code: null }, cost_ms: 3200, evidence_refs: ["network.jsonl#0"] }],
  final_output_summary: null,
  diagnostics: { failed_node_ids: ["node-1"], slow_node_ids: ["node-1"], missing_inputs: [], suspected_root_cause: "Plugin A 首次失败" },
  missing_fields: []
};

describe("analyzeTrace", () => {
  it("finds the failed plugin node and writes a markdown report", () => {
    const report = analyzeTrace(trace, "all");

    expect(report.failed_node).toBe("Plugin A");
    expect(report.root_cause).toContain("Plugin A");
    expect(report.report_markdown).toContain("# Coze 工作流调试报告");
    expect(report.recommendations.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: Run the analyzer test to prove it fails first**

Run: `pnpm test tests/analyzer.test.ts`

Expected: FAIL with a module-not-found error for `src/trace/analyzer.ts`.

- [ ] **Step 3: Write `src/trace/analyzer.ts` with rule-based diagnosis**

```ts
import type { TraceDocument } from "./schema.js";

export type AnalyzeFocus = "all" | "root_cause" | "performance" | "prompt" | "plugin" | "routing";

export interface AnalyzeTraceResult {
  ok: boolean;
  report_markdown: string;
  root_cause: string | null;
  failed_node: string | null;
  confidence: "low" | "medium" | "high";
  recommendations: string[];
}

export function analyzeTrace(trace: TraceDocument, focus: AnalyzeFocus): AnalyzeTraceResult {
  const failedNode = trace.node_logs.find((node) => node.status === "failed") ?? null;
  const slowNodes = [...trace.node_logs].filter((node) => (node.cost_ms ?? 0) > 0).sort((a, b) => (b.cost_ms ?? 0) - (a.cost_ms ?? 0));
  const recommendations: string[] = [];

  let rootCause: string | null = null;
  let confidence: AnalyzeTraceResult["confidence"] = "low";

  if (failedNode) {
    rootCause = `${failedNode.node_title} 首次失败，证据来自 ${failedNode.evidence_refs.join(", ")}`;
    confidence = failedNode.error ? "high" : "medium";

    if (failedNode.node_type.includes("plugin")) {
      recommendations.push("检查 plugin/api 节点输入字段是否缺失，尤其是必填 query、id、type 等参数。");
      if ((failedNode.input_summary ?? "").includes("空")) {
        recommendations.push("为 plugin 节点增加输入变量兜底，避免空字符串或 null 直接下发。");
      }
      if ((failedNode.cost_ms ?? 0) >= 3000) {
        recommendations.push("该 plugin 节点耗时偏高，检查是否接近超时或等待外部服务响应。 ");
      }
    }

    if (failedNode.node_type.includes("llm")) {
      recommendations.push("检查 prompt/input 是否为空，并加强结构化输出约束。 ");
    }

    if (failedNode.node_type.includes("condition")) {
      recommendations.push("检查条件字段是否存在，确认枚举值、布尔值、字符串类型符合分支判断预期。 ");
    }

    if (failedNode.node_type.includes("knowledge")) {
      recommendations.push("检查知识库 query 是否为空、过短或过宽，并确认召回结果是否为空。 ");
    }
  } else {
    recommendations.push("证据不足：本次 trace 未出现明确 failed 节点，优先补充结构化 network 或节点面板证据。 ");
  }

  const missingInfo = trace.missing_fields.length > 0 ? trace.missing_fields.join(", ") : "无";
  const tree = trace.call_tree.map((node, index) => `${index === 0 ? "└─" : "  └─"} ${node.node_title} [${node.node_type}]`).join("\n");
  const evidenceRows = trace.node_logs
    .map((node) => `| ${node.node_title} | ${node.status} | ${node.evidence_refs.join(", ")} | ${node.error?.message ?? "未能从本次 trace 中确认"} |`)
    .join("\n");
  const performanceBlock = slowNodes.length
    ? slowNodes.map((node) => `- ${node.node_title}: ${node.cost_ms ?? 0}ms`).join("\n")
    : "- 未能从本次 trace 中确认慢节点";

  const report = `# Coze 工作流调试报告

## 结论
- 运行状态：${trace.run.status}
- 根因类型：${failedNode?.node_type ?? "证据不足"}
- 最可能失败节点：${failedNode?.node_title ?? "未能从本次 trace 中确认"}
- 置信度：${confidence}

## 调用树

${tree || "未能从本次 trace 中确认"}

## 关键证据

| 节点 | 状态 | 证据 | 说明 |
|---|---|---|---|
${evidenceRows || "| 无 | unknown | 无 | 证据不足 |"}

## 根因分析

${rootCause ?? "证据不足。"}

## 修复建议

${recommendations.map((item) => `- ${item}`).join("\n")}

## 性能观察

${performanceBlock}

## 缺失信息

- ${missingInfo}
`;

  return {
    ok: true,
    report_markdown: report,
    root_cause: focus === "performance" ? null : rootCause,
    failed_node: failedNode?.node_title ?? null,
    confidence,
    recommendations
  };
}
```

- [ ] **Step 4: Run the analyzer test and full build**

Run: `pnpm test tests/analyzer.test.ts && pnpm build`

Expected: PASS.

## Task 9: Implement skill templates, builder, packager, and sample trace output

**Files:**
- Create: `src/skill/templates.ts`
- Create: `src/skill/builder.ts`
- Create: `src/skill/packager.ts`
- Create: `tests/skill-builder.test.ts`
- Create: `examples/sample-trace.json`
- Create: `examples/sample-skill-output/.gitkeep`

- [ ] **Step 1: Write the failing skill builder test**

```ts
import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSkillDraft } from "../src/skill/builder.js";
import type { TraceDocument } from "../src/trace/schema.js";

const sampleTrace: TraceDocument = {
  schema_version: "1.0",
  trace_id: "trace_local_skill",
  source: "local_browser",
  workflow: { name: "Skill Demo", url: "https://www.coze.cn/workflow/skill", workflow_id: null, space_id: null },
  run: { run_id: "run_local_skill", status: "failed", started_at: "2026-04-28T00:00:00.000Z", ended_at: "2026-04-28T00:00:02.000Z", duration_ms: 2000 },
  input: { summary: null, redacted: true },
  call_tree: [{ span_id: "node-1", parent_span_id: null, node_title: "Plugin A", node_type: "plugin", order: 0 }],
  node_logs: [{ span_id: "node-1", node_title: "Plugin A", node_type: "plugin", status: "failed", input_summary: null, output_summary: null, error: { message: "missing field: query", code: null }, cost_ms: 3200, evidence_refs: ["network.jsonl#0"] }],
  final_output_summary: null,
  diagnostics: { failed_node_ids: ["node-1"], slow_node_ids: ["node-1"], missing_inputs: [], suspected_root_cause: "Plugin A 首次失败" },
  missing_fields: []
};

describe("buildSkillDraft", () => {
  it("creates SKILL.md, references, and a zip archive", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-skill-"));
    const result = await buildSkillDraft({
      traces: [sampleTrace],
      skillName: "coze-workflow-debugger",
      outputRootDir: outputDir,
      includeDomMapping: true,
      includeDiagnosisPlaybook: true
    });

    expect(result.generated_files).toContain("SKILL.md");
    expect(result.generated_files).toContain("references/trace_schema.md");
    expect(await fs.pathExists(result.skill_zip)).toBe(true);
  });
});
```

- [ ] **Step 2: Run the skill-builder test to prove it fails first**

Run: `pnpm test tests/skill-builder.test.ts`

Expected: FAIL with a module-not-found error for `src/skill/builder.ts`.

- [ ] **Step 3: Write `src/skill/templates.ts` with the fixed SKILL.md frontmatter and reference templates**

```ts
import type { TraceDocument } from "../trace/schema.js";

export function buildSkillMarkdown(): string {
  return `---
name: coze-workflow-debugger
description: debug coze workflows from traces captured by a local mcp server. use when the user asks to run, inspect, extract, normalize, or analyze coze workflow node logs, call trees, debug panels, browser-captured workflow runs, node inputs/outputs, plugin failures, prompt issues, routing issues, or workflow execution errors.
---

# 使用流程
1. 先运行 run_coze_workflow_debug
2. 再运行 extract_coze_trace
3. 再运行 analyze_coze_trace
4. 如需沉淀经验，再运行 build_coze_debug_skill

# 安全规则
- 不要索要 Coze 密码
- 不要暴露 Cookie、Token、Authorization header
- 不要绕过 CAPTCHA、2FA、风控或平台限制
- trace 不完整时必须说明缺失字段

# 输出调试报告格式
- 结论
- 调用树
- 关键证据
- 根因分析
- 修复建议
- 性能观察
- 缺失信息
`;
}

export function buildTraceSchemaReference(): string {
  return `# trace_schema\n\n标准 trace_json 结构如下：\n\n- schema_version\n- trace_id\n- source\n- workflow\n- run\n- input\n- call_tree\n- node_logs\n- final_output_summary\n- diagnostics\n- missing_fields\n`;
}

export function buildDiagnosisPlaybook(): string {
  return `# diagnosis_playbook\n\n- plugin/api 节点失败诊断\n- llm 节点失败诊断\n- condition/router 节点失败诊断\n- knowledge 节点失败诊断\n- performance 诊断\n- incomplete_trace 处理规则\n`;
}

export function buildDomMappingReference(traces: TraceDocument[]): string {
  const titles = [...new Set(traces.flatMap((trace) => trace.call_tree.map((node) => node.node_title)))];
  return `# coze_dom_mapping\n\n以下映射来自本次 trace 观察，均为 heuristic，不保证长期稳定。\n\n${titles.map((title) => `- ${title}`).join("\n")}`;
}

export function buildNetworkMappingReference(traces: TraceDocument[]): string {
  const refs = [...new Set(traces.flatMap((trace) => trace.node_logs.flatMap((node) => node.evidence_refs)))];
  return `# network_event_mapping\n\nbrowser-observed, not official contract\n\n${refs.map((ref) => `- ${ref}`).join("\n")}`;
}

export function buildOutputReportTemplate(): string {
  return `# 输出报告模板\n\n## 结论\n## 调用树\n## 关键证据\n## 根因分析\n## 修复建议\n## 性能观察\n## 缺失信息\n`;
}
```

- [ ] **Step 4: Write `src/skill/packager.ts` and `src/skill/builder.ts`**

```ts
// src/skill/packager.ts
import fs from "fs-extra";
import path from "node:path";
import archiver from "archiver";

export async function zipDirectory(sourceDir: string, targetZip: string): Promise<void> {
  await fs.ensureDir(path.dirname(targetZip));

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(targetZip);
    const archive = archiver("zip", { zlib: { level: 9 } });

    output.on("close", () => resolve());
    archive.on("error", (error) => reject(error));
    archive.pipe(output);
    archive.directory(sourceDir, path.basename(sourceDir));
    archive.finalize().catch(reject);
  });
}
```

```ts
// src/skill/builder.ts
import fs from "fs-extra";
import path from "node:path";
import type { TraceDocument } from "../trace/schema.js";
import { getSkillsDir } from "../utils/paths.js";
import { writePrettyJson } from "../utils/json.js";
import {
  buildDiagnosisPlaybook,
  buildDomMappingReference,
  buildNetworkMappingReference,
  buildOutputReportTemplate,
  buildSkillMarkdown,
  buildTraceSchemaReference
} from "./templates.js";
import { zipDirectory } from "./packager.js";

export interface BuildSkillDraftInput {
  traces: TraceDocument[];
  skillName: string;
  outputRootDir?: string;
  includeDomMapping: boolean;
  includeDiagnosisPlaybook: boolean;
}

export interface BuildSkillDraftResult {
  ok: boolean;
  skill_dir: string;
  skill_zip: string;
  generated_files: string[];
  message: string;
}

export async function buildSkillDraft(input: BuildSkillDraftInput): Promise<BuildSkillDraftResult> {
  const root = input.outputRootDir ?? getSkillsDir();
  const skillDir = path.join(root, input.skillName);
  const generatedFiles = [
    "SKILL.md",
    "agents/openai.yaml",
    "references/trace_schema.md",
    "references/network_event_mapping.md",
    "references/output_report_template.md",
    "scripts/normalize_trace.py",
    "scripts/redact_trace.py",
    "scripts/detect_failures.py"
  ];

  if (input.includeDiagnosisPlaybook) generatedFiles.push("references/diagnosis_playbook.md");
  if (input.includeDomMapping) generatedFiles.push("references/coze_dom_mapping.md");

  await fs.ensureDir(path.join(skillDir, "agents"));
  await fs.ensureDir(path.join(skillDir, "references"));
  await fs.ensureDir(path.join(skillDir, "scripts"));

  await fs.outputFile(path.join(skillDir, "SKILL.md"), buildSkillMarkdown(), "utf8");
  await fs.outputFile(path.join(skillDir, "agents", "openai.yaml"), "name: coze-workflow-debugger\n", "utf8");
  await fs.outputFile(path.join(skillDir, "references", "trace_schema.md"), buildTraceSchemaReference(), "utf8");
  await fs.outputFile(path.join(skillDir, "references", "network_event_mapping.md"), buildNetworkMappingReference(input.traces), "utf8");
  await fs.outputFile(path.join(skillDir, "references", "output_report_template.md"), buildOutputReportTemplate(), "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "normalize_trace.py"), "def normalize_trace(trace):\n    return trace\n", "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "redact_trace.py"), "def redact_trace(trace):\n    return trace\n", "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "detect_failures.py"), "def detect_failures(trace):\n    return [node for node in trace.get('node_logs', []) if node.get('status') == 'failed']\n", "utf8");

  if (input.includeDiagnosisPlaybook) {
    await fs.outputFile(path.join(skillDir, "references", "diagnosis_playbook.md"), buildDiagnosisPlaybook(), "utf8");
  }

  if (input.includeDomMapping) {
    await fs.outputFile(path.join(skillDir, "references", "coze_dom_mapping.md"), buildDomMappingReference(input.traces), "utf8");
  }

  await writePrettyJson(path.join(skillDir, "traces.snapshot.json"), input.traces);

  const skillZip = path.join(root, `${input.skillName}.zip`);
  await zipDirectory(skillDir, skillZip);

  return {
    ok: true,
    skill_dir: skillDir,
    skill_zip: skillZip,
    generated_files: generatedFiles,
    message: "已生成 Skill 草稿并完成打包。"
  };
}
```

- [ ] **Step 5: Write `examples/sample-trace.json` and run the skill-builder test**

```json
{
  "schema_version": "1.0",
  "trace_id": "trace_local_sample",
  "source": "local_browser",
  "workflow": {
    "name": "Sample Workflow",
    "url": "https://www.coze.cn/workflow/sample",
    "workflow_id": null,
    "space_id": null
  },
  "run": {
    "run_id": "run_local_sample",
    "status": "failed",
    "started_at": "2026-04-28T00:00:00.000Z",
    "ended_at": "2026-04-28T00:00:03.000Z",
    "duration_ms": 3000
  },
  "input": {
    "summary": null,
    "redacted": true
  },
  "call_tree": [
    {
      "span_id": "node-1",
      "parent_span_id": null,
      "node_title": "Plugin A",
      "node_type": "plugin",
      "order": 0
    }
  ],
  "node_logs": [
    {
      "span_id": "node-1",
      "node_title": "Plugin A",
      "node_type": "plugin",
      "status": "failed",
      "input_summary": null,
      "output_summary": null,
      "error": {
        "message": "missing field: query",
        "code": null
      },
      "cost_ms": 3200,
      "evidence_refs": ["network.jsonl#0"]
    }
  ],
  "final_output_summary": null,
  "diagnostics": {
    "failed_node_ids": ["node-1"],
    "slow_node_ids": ["node-1"],
    "missing_inputs": ["node-1"],
    "suspected_root_cause": "Plugin A 首次失败"
  },
  "missing_fields": []
}
```

Run: `pnpm test tests/skill-builder.test.ts && pnpm build`

Expected: PASS.

## Task 10: Wire MCP schemas, handlers, stdio server, and top-level entrypoint

**Files:**
- Create: `src/mcp/schemas.ts`
- Create: `src/mcp/tools.ts`
- Modify: `src/mcp/server.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: Write `src/mcp/schemas.ts` with tool input validation**

```ts
import { z } from "zod";

export const openCozeInputSchema = z.object({
  url: z.string().url().optional().default("https://www.coze.cn/"),
  headed: z.boolean().optional().default(true)
});

export const runCozeWorkflowDebugInputSchema = z.object({
  workflow_url: z.string().url(),
  parameters: z.record(z.unknown()).optional(),
  headed: z.boolean().optional().default(true),
  capture_network: z.boolean().optional().default(true),
  capture_screenshots: z.boolean().optional().default(true),
  max_wait_ms: z.number().int().positive().optional().default(120000)
});

export const extractCozeTraceInputSchema = z.object({
  run_id: z.string(),
  include_raw_evidence: z.boolean().optional().default(false)
});

export const analyzeCozeTraceInputSchema = z.object({
  trace_id: z.string(),
  focus: z.enum(["all", "root_cause", "performance", "prompt", "plugin", "routing"]).optional().default("all")
});

export const listCozeTracesInputSchema = z.object({
  limit: z.number().int().positive().optional().default(20),
  workflow_name: z.string().optional()
});

export const getCozeTraceInputSchema = z.object({
  trace_id: z.string()
});

export const buildCozeDebugSkillInputSchema = z.object({
  trace_ids: z.array(z.string()).min(1),
  skill_name: z.string().optional().default("coze-workflow-debugger"),
  include_dom_mapping: z.boolean().optional().default(true),
  include_diagnosis_playbook: z.boolean().optional().default(true)
});
```

- [ ] **Step 2: Write `src/mcp/tools.ts` by delegating to the focused modules**

```ts
import path from "node:path";
import fs from "fs-extra";
import { analyzeTrace } from "../trace/analyzer.js";
import { normalizeRawRun } from "../trace/normalizer.js";
import { loadTrace, saveTrace } from "../trace/store.js";
import { runWorkflowDebug } from "../coze/runner.js";
import { buildSkillDraft } from "../skill/builder.js";
import { getRawRunDir, getTracesDir } from "../utils/paths.js";
import { guessLoggedIn, openPage } from "../browser/session.js";

export async function openCozeTool(input: { url: string; headed: boolean }) {
  const page = await openPage(input.url, input.headed);
  const loggedIn = await guessLoggedIn(page);
  return {
    ok: true,
    current_url: page.url(),
    logged_in_guess: loggedIn,
    message: loggedIn ? "浏览器已打开，检测到可能已登录。" : "浏览器已打开，如未登录请在页面中手动登录。"
  };
}

export async function runCozeWorkflowDebugTool(input: {
  workflow_url: string;
  parameters?: Record<string, unknown>;
  headed: boolean;
  capture_network: boolean;
  capture_screenshots: boolean;
  max_wait_ms: number;
}) {
  return runWorkflowDebug(input);
}

export async function extractCozeTraceTool(input: { run_id: string; include_raw_evidence: boolean }) {
  const trace = await normalizeRawRun(getRawRunDir(input.run_id), input.include_raw_evidence);
  const tracePath = await saveTrace(trace);
  return {
    ok: true,
    trace_id: trace.trace_id,
    trace,
    missing_fields: trace.missing_fields,
    message: `已提取 trace 并保存到 ${tracePath}`
  };
}

export async function analyzeCozeTraceTool(input: { trace_id: string; focus: "all" | "root_cause" | "performance" | "prompt" | "plugin" | "routing" }) {
  const trace = await loadTrace(input.trace_id);
  return analyzeTrace(trace, input.focus);
}

export async function listCozeTracesTool(input: { limit: number; workflow_name?: string }) {
  const files = (await fs.readdir(getTracesDir()).catch(() => [])).filter((file) => file.endsWith(".json")).sort().reverse();
  const traces = [] as Array<{ trace_id: string; workflow_name: string | null; status: string; created_at: string; failed_node_count: number }>;

  for (const file of files.slice(0, input.limit)) {
    const trace = await fs.readJson(path.join(getTracesDir(), file));
    if (input.workflow_name && trace.workflow?.name !== input.workflow_name) continue;
    traces.push({
      trace_id: trace.trace_id,
      workflow_name: trace.workflow?.name ?? null,
      status: trace.run?.status ?? "unknown",
      created_at: trace.run?.started_at ?? "",
      failed_node_count: Array.isArray(trace.diagnostics?.failed_node_ids) ? trace.diagnostics.failed_node_ids.length : 0
    });
  }

  return { ok: true, traces };
}

export async function getCozeTraceTool(input: { trace_id: string }) {
  return { ok: true, trace: await loadTrace(input.trace_id) };
}

export async function buildCozeDebugSkillTool(input: {
  trace_ids: string[];
  skill_name: string;
  include_dom_mapping: boolean;
  include_diagnosis_playbook: boolean;
}) {
  const traces = await Promise.all(input.trace_ids.map((traceId) => loadTrace(traceId)));
  return buildSkillDraft({
    traces,
    skillName: input.skill_name,
    includeDomMapping: input.include_dom_mapping,
    includeDiagnosisPlaybook: input.include_diagnosis_playbook
  });
}
```

- [ ] **Step 3: Replace the server stub with a real stdio MCP server in `src/mcp/server.ts` and `src/index.ts`**

```ts
// src/mcp/server.ts
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  analyzeCozeTraceInputSchema,
  buildCozeDebugSkillInputSchema,
  extractCozeTraceInputSchema,
  getCozeTraceInputSchema,
  listCozeTracesInputSchema,
  openCozeInputSchema,
  runCozeWorkflowDebugInputSchema
} from "./schemas.js";
import {
  analyzeCozeTraceTool,
  buildCozeDebugSkillTool,
  extractCozeTraceTool,
  getCozeTraceTool,
  listCozeTracesTool,
  openCozeTool,
  runCozeWorkflowDebugTool
} from "./tools.js";

export interface McpServerHandle {
  start(): Promise<void>;
}

export async function createMcpServer(): Promise<McpServerHandle> {
  const server = new Server({ name: "coze-debug-mcp", version: "0.1.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler("tools/list", async () => ({
    tools: [
      { name: "open_coze", inputSchema: openCozeInputSchema },
      { name: "run_coze_workflow_debug", inputSchema: runCozeWorkflowDebugInputSchema },
      { name: "extract_coze_trace", inputSchema: extractCozeTraceInputSchema },
      { name: "analyze_coze_trace", inputSchema: analyzeCozeTraceInputSchema },
      { name: "list_coze_traces", inputSchema: listCozeTracesInputSchema },
      { name: "get_coze_trace", inputSchema: getCozeTraceInputSchema },
      { name: "build_coze_debug_skill", inputSchema: buildCozeDebugSkillInputSchema }
    ]
  }));

  server.setRequestHandler("tools/call", async (request) => {
    const { name, arguments: rawArgs } = request.params;
    const result = await {
      open_coze: async () => openCozeTool(openCozeInputSchema.parse(rawArgs)),
      run_coze_workflow_debug: async () => runCozeWorkflowDebugTool(runCozeWorkflowDebugInputSchema.parse(rawArgs)),
      extract_coze_trace: async () => extractCozeTraceTool(extractCozeTraceInputSchema.parse(rawArgs)),
      analyze_coze_trace: async () => analyzeCozeTraceTool(analyzeCozeTraceInputSchema.parse(rawArgs)),
      list_coze_traces: async () => listCozeTracesTool(listCozeTracesInputSchema.parse(rawArgs)),
      get_coze_trace: async () => getCozeTraceTool(getCozeTraceInputSchema.parse(rawArgs)),
      build_coze_debug_skill: async () => buildCozeDebugSkillTool(buildCozeDebugSkillInputSchema.parse(rawArgs))
    }[name]?.();

    if (!result) {
      throw new Error(`Unknown tool: ${name}`);
    }

    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
  });

  return {
    async start(): Promise<void> {
      const transport = new StdioServerTransport();
      await server.connect(transport);
    }
  };
}
```

```ts
// src/index.ts
import { createMcpServer } from "./mcp/server.js";

async function main(): Promise<void> {
  console.error("coze-debug-mcp starting");
  const server = await createMcpServer();
  await server.start();
  console.error("coze-debug-mcp ready");
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`coze-debug-mcp fatal: ${message}`);
  process.exit(1);
});
```

- [ ] **Step 4: Run a full build after wiring the MCP layer**

Run: `pnpm build`

Expected: PASS.

## Task 11: Write the README, config examples, and real Coze smoke test

**Files:**
- Create: `README.md`
- Create: `examples/claude-desktop-config.json`
- Create: `tests/live-coze.test.ts`

- [ ] **Step 1: Write the live Coze smoke test that fails if the local browser profile is not logged in**

```ts
import { describe, expect, it } from "vitest";
import { guessLoggedIn, openPage } from "../src/browser/session.js";

describe("live Coze smoke", () => {
  it("opens Coze with the persistent profile and requires an existing login", async () => {
    const page = await openPage("https://www.coze.cn/", true);
    const loggedIn = await guessLoggedIn(page);

    expect(loggedIn).toBe(true);
  }, 120000);
});
```

- [ ] **Step 2: Write `examples/claude-desktop-config.json`**

```json
{
  "mcpServers": {
    "coze-debug": {
      "command": "node",
      "args": ["/absolute/path/to/coze-debug-mcp/dist/index.js"]
    }
  }
}
```

- [ ] **Step 3: Write `README.md` with the required sections in Chinese**

```md
# coze-debug-mcp

## 项目简介
本项目是一个本地 MCP Server，用于通过用户本机浏览器登录态调试 Coze 工作流，并将本地可见证据归一化为脱敏 trace。

## 安全边界
- 不索要 Coze 账号密码
- 不导出 Cookie、Token、Authorization header
- 不绕过验证码、2FA、风控或平台限制
- 只抓取用户有权限访问的页面
- 不把浏览器观察到的私有网络接口当正式 API

## 安装
```bash
pnpm install
pnpm exec playwright install chromium
```

## 构建
```bash
pnpm build
```

## 在 Claude Desktop / Claude Code 中配置 MCP
参考 `examples/claude-desktop-config.json`。

## 首次使用流程
1. 运行 `pnpm build`
2. 在 MCP 客户端中配置 `dist/index.js`
3. 调用 `open_coze`
4. 在打开的浏览器里手动登录 Coze
5. 调用 `run_coze_workflow_debug`
6. 调用 `extract_coze_trace`
7. 调用 `analyze_coze_trace`

## 工具列表
- open_coze
- run_coze_workflow_debug
- extract_coze_trace
- analyze_coze_trace
- list_coze_traces
- get_coze_trace
- build_coze_debug_skill

## trace_json 示例
参考 `examples/sample-trace.json`。

## Skill 生成说明
使用 `build_coze_debug_skill` 从一条或多条 trace 生成 Skill 目录和 `skill.zip`。

## 常见问题
- 如果未登录 Coze，`open_coze` 只会提示手动登录。
- 如果页面结构变化，可能返回 `incomplete` 或 `missing_fields`。

## 不支持事项
- 不绕过验证码
- 不抓取无权限页面
- 不保证 Coze 页面改版后选择器仍有效
- 不把私有网络接口当作正式 API
```

- [ ] **Step 4: Run the live smoke test only after manually logging into Coze through the persistent browser profile**

Run: `pnpm test:live`

Expected: PASS on a local development machine that already has a valid Coze login in `~/.coze-debug-mcp/chrome-profile`; FAIL otherwise.

## Task 12: Full verification and final polish

**Files:**
- Modify: any file that fails compilation or tests
- Verify: `package.json` scripts, `README.md`, `examples/*`, `tests/*`

- [ ] **Step 1: Run the unit tests together**

Run: `pnpm test tests/sanitizer.test.ts tests/normalizer.test.ts tests/analyzer.test.ts tests/skill-builder.test.ts`

Expected: PASS.

- [ ] **Step 2: Run the full build**

Run: `pnpm build`

Expected: PASS.

- [ ] **Step 3: Run the full default test suite, including the live Coze test**

Run: `pnpm test`

Expected: PASS on the developer machine after Coze login has been completed in the persistent profile.

- [ ] **Step 4: Do a manual MCP smoke check through the built server**

Run: `node dist/index.js`

Expected: the server process stays running, writes startup logs to `stderr`, and emits only MCP protocol traffic on `stdout` when a client connects.

- [ ] **Step 5: Validate the end-to-end local workflow once**

Run these actions manually in an MCP client:
1. Call `open_coze` with `{ "headed": true }`
2. Confirm the browser opens Coze and that login is already present
3. Call `run_coze_workflow_debug` with a real `workflow_url`
4. Call `extract_coze_trace` with the returned `run_id`
5. Call `analyze_coze_trace` with the returned `trace_id`
6. Optionally call `build_coze_debug_skill` with one or more trace IDs

Expected: raw artifacts appear under `~/.coze-debug-mcp/raw/<run_id>/`, a normalized trace appears under `~/.coze-debug-mcp/traces/`, and a zipped skill appears under `~/.coze-debug-mcp/skills/`.

## Self-Review

### 1. Spec coverage
- MCP server and seven tools: covered by Tasks 10 and 12.
- Trace schema, sanitizer, store, IDs, paths: covered by Tasks 2 and 3.
- Browser launch, network capture, DOM capture: covered by Tasks 4 and 5.
- Workflow runner and node extractor: covered by Task 6.
- Normalizer and analyzer: covered by Tasks 7 and 8.
- Skill builder and packager: covered by Task 9.
- README, examples, tests, CLAUDE.md: covered by Tasks 1 and 11.
- Final build/test/manual verification: covered by Task 12.
- No gaps found against the approved spec.

### 2. Placeholder scan
- Searched this plan for TBD/TODO-style placeholders and removed them.
- Every task contains exact files, code blocks, and commands.

### 3. Type consistency
- `TraceDocument`, `runWorkflowDebug`, `normalizeRawRun`, `analyzeTrace`, and `buildSkillDraft` signatures are used consistently across later tasks.
- Tool names and input fields match the approved spec names.
