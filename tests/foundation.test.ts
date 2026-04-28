import fs from "fs-extra";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:os", () => ({
  default: {
    homedir: () => `${process.cwd()}/.tmp-test-home`
  }
}));

const mockedHome = path.join(process.cwd(), ".tmp-test-home");

import { traceSchema, type TraceDocument } from "../src/trace/schema.js";
import { ensureRunArtifactsDir, loadTrace, saveTrace } from "../src/trace/store.js";
import { createRunId, createSpanId, createTraceId, slugify } from "../src/utils/ids.js";
import { readJsonFile, writeJsonLines, writePrettyJson } from "../src/utils/json.js";
import {
  getBaseDataDir,
  getChromeProfileDir,
  getRawRunDir,
  getRawRunsDir,
  getSkillsDir,
  getTracesDir
} from "../src/utils/paths.js";

beforeEach(async () => {
  await fs.remove(mockedHome);
  await fs.ensureDir(mockedHome);
});

afterEach(async () => {
  await fs.remove(mockedHome);
});

function buildTraceDocument(): TraceDocument {
  return {
    schema_version: "1.0",
    trace_id: "trace_local_2026-04-28T09-30-00-000Z",
    source: "local_browser",
    workflow: {
      name: "Demo Workflow",
      url: "https://www.coze.cn/workflow/demo",
      workflow_id: "wf_demo",
      space_id: "space_demo"
    },
    run: {
      run_id: "run_local_2026-04-28T09-30-00-000Z",
      status: "completed",
      started_at: "2026-04-28T09:30:00.000Z",
      ended_at: "2026-04-28T09:31:00.000Z",
      duration_ms: 60000
    },
    input: {
      summary: "已脱敏输入摘要",
      redacted: true
    },
    call_tree: [
      {
        span_id: "start-0",
        parent_span_id: null,
        node_title: "Start",
        node_type: "start",
        order: 0
      }
    ],
    node_logs: [
      {
        span_id: "start-0",
        node_title: "Start",
        node_type: "start",
        status: "success",
        input_summary: null,
        output_summary: "完成",
        error: null,
        cost_ms: 1,
        evidence_refs: []
      }
    ],
    final_output_summary: "执行成功",
    diagnostics: {
      failed_node_ids: [],
      slow_node_ids: [],
      missing_inputs: [],
      suspected_root_cause: null
    },
    missing_fields: []
  };
}

describe("paths", () => {
  it("resolves all project data directories under the local home folder", () => {
    const baseDir = path.join(mockedHome, ".coze-debug-mcp");

    expect(getBaseDataDir()).toBe(baseDir);
    expect(getChromeProfileDir()).toBe(path.join(baseDir, "chrome-profile"));
    expect(getRawRunsDir()).toBe(path.join(baseDir, "raw"));
    expect(getRawRunDir("run-123")).toBe(path.join(baseDir, "raw", "run-123"));
    expect(getTracesDir()).toBe(path.join(baseDir, "traces"));
    expect(getSkillsDir()).toBe(path.join(baseDir, "skills"));
  });
});

describe("ids", () => {
  it("creates deterministic local ids and slug fallbacks", () => {
    const now = new Date("2026-04-28T09:30:00.000Z");

    expect(slugify("  Node Title / 测试  ")).toBe("node-title");
    expect(createRunId(now)).toBe("run_local_2026-04-28T09-30-00-000Z");
    expect(createTraceId(now)).toBe("trace_local_2026-04-28T09-30-00-000Z");
    expect(createSpanId("Node Title", 2, "node_1")).toBe("node_1");
    expect(createSpanId("Node Title", 2, null)).toBe("node-title-2");
  });
});

describe("json helpers", () => {
  it("writes pretty json, reads json, and writes json lines", async () => {
    const jsonPath = path.join(mockedHome, "sample.json");
    const linesPath = path.join(mockedHome, "sample.jsonl");
    const payload = { ok: true, message: "hello" };

    await writePrettyJson(jsonPath, payload);
    expect(await fs.readFile(jsonPath, "utf8")).toBe(`{
  "ok": true,
  "message": "hello"
}\n`);
    await expect(readJsonFile<typeof payload>(jsonPath)).resolves.toEqual(payload);

    await writeJsonLines(linesPath, [{ id: 1 }, { id: 2 }]);
    expect(await fs.readFile(linesPath, "utf8")).toBe(`{"id":1}\n{"id":2}\n`);
  });
});

describe("trace schema and store", () => {
  it("accepts a valid trace document and persists it to the traces directory", async () => {
    const trace = traceSchema.parse(buildTraceDocument());

    const artifactsDir = await ensureRunArtifactsDir(trace.run.run_id);
    expect(artifactsDir).toBe(getRawRunDir(trace.run.run_id));
    expect(await fs.pathExists(artifactsDir)).toBe(true);

    const tracePath = await saveTrace(trace);
    expect(tracePath).toBe(path.join(getTracesDir(), `${trace.trace_id}.json`));
    expect(await fs.pathExists(tracePath)).toBe(true);
    await expect(loadTrace(trace.trace_id)).resolves.toEqual(trace);
  });
});
