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
