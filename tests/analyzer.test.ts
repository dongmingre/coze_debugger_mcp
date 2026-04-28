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
