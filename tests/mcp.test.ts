import fs from "fs-extra";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sharedFiles = {
  tracesDir: `${process.cwd()}/.tmp-mcp-tests/traces`,
  rawRunDir: `${process.cwd()}/.tmp-mcp-tests/raw/run_local_demo`
};

const openPageMock = vi.fn();
const guessLoggedInMock = vi.fn();
const runWorkflowDebugMock = vi.fn();
const normalizeRawRunMock = vi.fn();
const saveTraceMock = vi.fn();
const loadTraceMock = vi.fn();
const analyzeTraceMock = vi.fn();
const buildSkillDraftMock = vi.fn();
const serverConnectMock = vi.fn();
const stdioCtorMock = vi.fn(() => ({ kind: "stdio-transport" }));
let requestHandlers = new Map<string, (request?: any) => Promise<any> | any>();

function getMethodKey(schemaOrMethod: unknown): string {
  if (typeof schemaOrMethod === "string") {
    return schemaOrMethod;
  }

  const schema = schemaOrMethod as {
    shape?: { method?: { value?: string; _def?: { value?: string } } };
    _def?: { shape?: (() => { method?: { value?: string; _def?: { value?: string } } }) | { method?: { value?: string; _def?: { value?: string } } } };
  };
  const direct = schema.shape?.method?.value ?? schema.shape?.method?._def?.value;
  if (typeof direct === "string") {
    return direct;
  }

  const maybeShape = typeof schema._def?.shape === "function" ? schema._def.shape() : schema._def?.shape;
  const nested = maybeShape?.method?.value ?? maybeShape?.method?._def?.value;
  if (typeof nested === "string") {
    return nested;
  }

  throw new Error("Unable to derive request handler method key");
}

vi.mock("@modelcontextprotocol/sdk/server/index.js", () => ({
  Server: class FakeServer {
    onerror: ((error: unknown) => void) | null = null;

    constructor(public readonly meta: unknown, public readonly options: unknown) {}

    setRequestHandler(methodOrSchema: unknown, handler: (request?: any) => Promise<any> | any): void {
      requestHandlers.set(getMethodKey(methodOrSchema), handler);
    }

    async connect(transport: unknown): Promise<void> {
      await serverConnectMock(transport);
    }
  }
}));

vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
  StdioServerTransport: class FakeStdioServerTransport {
    constructor() {
      return stdioCtorMock();
    }
  }
}));

vi.mock("../src/browser/session.js", () => ({
  openPage: openPageMock,
  guessLoggedIn: guessLoggedInMock
}));

vi.mock("../src/coze/runner.js", () => ({
  runWorkflowDebug: runWorkflowDebugMock
}));

vi.mock("../src/trace/normalizer.js", () => ({
  normalizeRawRun: normalizeRawRunMock
}));

vi.mock("../src/trace/store.js", () => ({
  saveTrace: saveTraceMock,
  loadTrace: loadTraceMock
}));

vi.mock("../src/trace/analyzer.js", () => ({
  analyzeTrace: analyzeTraceMock
}));

vi.mock("../src/skill/builder.js", () => ({
  buildSkillDraft: buildSkillDraftMock
}));

vi.mock("../src/utils/paths.js", () => ({
  getRawRunDir: (runId: string) => `${process.cwd()}/.tmp-mcp-tests/raw/${runId}`,
  getTracesDir: () => sharedFiles.tracesDir
}));

beforeEach(async () => {
  requestHandlers = new Map();
  vi.resetModules();
  openPageMock.mockReset();
  guessLoggedInMock.mockReset();
  runWorkflowDebugMock.mockReset();
  normalizeRawRunMock.mockReset();
  saveTraceMock.mockReset();
  loadTraceMock.mockReset();
  analyzeTraceMock.mockReset();
  buildSkillDraftMock.mockReset();
  serverConnectMock.mockReset();
  stdioCtorMock.mockReset();
  stdioCtorMock.mockReturnValue({ kind: "stdio-transport" });
  await fs.remove(`${process.cwd()}/.tmp-mcp-tests`);
  await fs.ensureDir(sharedFiles.tracesDir);
  await fs.ensureDir(sharedFiles.rawRunDir);
});

afterEach(async () => {
  await fs.remove(`${process.cwd()}/.tmp-mcp-tests`);
});

describe("mcp tools", () => {
  it("delegates each tool handler to the focused modules", async () => {
    const page = { url: () => "https://www.coze.cn/workflow/demo" };
    openPageMock.mockResolvedValue(page);
    guessLoggedInMock.mockResolvedValue(true);
    runWorkflowDebugMock.mockResolvedValue({ ok: true, run_id: "run_local_demo" });
    normalizeRawRunMock.mockResolvedValue({ trace_id: "trace_local_demo", missing_fields: [], workflow: {}, run: {} });
    saveTraceMock.mockResolvedValue("/tmp/trace.json");
    loadTraceMock.mockResolvedValue({ trace_id: "trace_local_demo" });
    analyzeTraceMock.mockReturnValue({ ok: true, report_markdown: "# report" });
    buildSkillDraftMock.mockResolvedValue({ ok: true, skill_zip: "/tmp/skill.zip" });
    await fs.writeJson(path.join(sharedFiles.tracesDir, "trace_local_demo.json"), {
      trace_id: "trace_local_demo",
      workflow: { name: "Demo Workflow" },
      run: { status: "failed", started_at: "2026-04-28T00:00:00.000Z" },
      diagnostics: { failed_node_ids: ["node-1"] }
    });

    const tools = await import("../src/mcp/tools.js");

    await expect(tools.openCozeTool({ url: "https://www.coze.cn/", headed: true })).resolves.toMatchObject({
      ok: true,
      current_url: "https://www.coze.cn/workflow/demo",
      logged_in_guess: true
    });
    await expect(
      tools.runCozeWorkflowDebugTool({
        workflow_url: "https://www.coze.cn/workflow/demo",
        parameters: { query: "hello" },
        headed: true,
        capture_network: true,
        capture_screenshots: true,
        max_wait_ms: 1000
      })
    ).resolves.toEqual({ ok: true, run_id: "run_local_demo" });
    await expect(tools.extractCozeTraceTool({ run_id: "run_local_demo", include_raw_evidence: false })).resolves.toMatchObject({
      ok: true,
      trace_id: "trace_local_demo",
      message: expect.stringContaining("/tmp/trace.json")
    });
    await expect(tools.analyzeCozeTraceTool({ trace_id: "trace_local_demo", focus: "all" })).resolves.toEqual({ ok: true, report_markdown: "# report" });
    await expect(tools.listCozeTracesTool({ limit: 10 })).resolves.toEqual({
      ok: true,
      traces: [
        {
          trace_id: "trace_local_demo",
          workflow_name: "Demo Workflow",
          status: "failed",
          created_at: "2026-04-28T00:00:00.000Z",
          failed_node_count: 1
        }
      ]
    });
    await expect(tools.getCozeTraceTool({ trace_id: "trace_local_demo" })).resolves.toEqual({ ok: true, trace: { trace_id: "trace_local_demo" } });
    await expect(
      tools.buildCozeDebugSkillTool({
        trace_ids: ["trace_local_demo"],
        skill_name: "coze-workflow-debugger",
        include_dom_mapping: true,
        include_diagnosis_playbook: true
      })
    ).resolves.toEqual({ ok: true, skill_zip: "/tmp/skill.zip" });
  });
});

describe("mcp server", () => {
  it("registers tool list and tool call handlers and starts with stdio transport", async () => {
    openPageMock.mockResolvedValue({ url: () => "https://www.coze.cn/" });
    guessLoggedInMock.mockResolvedValue(false);

    const { createMcpServer } = await import("../src/mcp/server.js");
    const server = await createMcpServer();

    const listHandler = requestHandlers.get("tools/list");
    const callHandler = requestHandlers.get("tools/call");

    expect(listHandler).toBeTypeOf("function");
    expect(callHandler).toBeTypeOf("function");

    const listed = await listHandler?.();
    expect(listed.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "open_coze" }),
        expect.objectContaining({ name: "run_coze_workflow_debug" }),
        expect.objectContaining({ name: "extract_coze_trace" }),
        expect.objectContaining({ name: "analyze_coze_trace" }),
        expect.objectContaining({ name: "list_coze_traces" }),
        expect.objectContaining({ name: "get_coze_trace" }),
        expect.objectContaining({ name: "build_coze_debug_skill" })
      ])
    );

    const called = await callHandler?.({ method: "tools/call", params: { name: "open_coze", arguments: { headed: true } } });
    expect(JSON.parse(called.content[0].text)).toMatchObject({ ok: true, logged_in_guess: false });

    await server.start();
    expect(serverConnectMock).toHaveBeenCalledWith({ kind: "stdio-transport" });
  });
});
