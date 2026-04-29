import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeRawRun } from "../src/trace/normalizer.js";

function expectUniqueSpanIds(trace: Awaited<ReturnType<typeof normalizeRawRun>>): void {
  const spanIds = trace.node_logs.map((node) => node.span_id);
  expect(new Set(spanIds).size).toBe(spanIds.length);
}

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

  it("merges structured network, detail panel, and canvas evidence by node id with precedence", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_precedence",
      trace_id: "trace_local_precedence",
      workflow_url: "https://www.coze.cn/workflow/precedence",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.500Z"
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        id: "net-1",
        timestamp: "2026-04-28T00:00:01.000Z",
        url_hash: "abc",
        url_hint: "https://www.coze.cn/api/debug",
        method: "POST",
        resource_type: "fetch",
        status: 200,
        request_headers_sanitized: {},
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              {
                nodeId: "node-1",
                nodeName: "Plugin A",
                execute_status: "Success",
                outputs: { answer: "network output wins" },
                duration_ms: 1234
              }
            ]
          }
        },
        matched_reason: "structured-node"
      })}\n`,
      "utf8"
    );

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_id: "node-1",
        node_title: "Plugin A",
        status: "Failed",
        input_summary: "DOM input fills missing network input",
        output_summary: "DOM output should lose",
        error_message: null,
        cost_ms: 9999,
        panel_text: "Plugin A\nStatus: Failed\nInput: DOM input fills missing network input\nOutput: DOM output should lose\nDuration: 9999 ms",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      }
    ]);

    await fs.writeJson(path.join(dir, "node-panels.json"), [
      {
        node_id: "node-1",
        node_title: "Plugin A",
        status: "unknown",
        input_summary: null,
        output_summary: null,
        error_message: null,
        cost_ms: null,
        evidence_ref: "node-panels.json#0"
      }
    ]);

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Precedence Workflow",
      url_hint: "https://www.coze.cn/workflow/precedence",
      buttons: ["运行"],
      textareas: 1,
      editable_count: 0,
      possible_node_labels: ["Plugin A"],
      visible_error_texts: []
    });

    await fs.writeFile(path.join(dir, "visible_text.txt"), "Plugin A canvas fallback", "utf8");

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(1);
    expect(trace.node_logs[0]).toMatchObject({
      span_id: "node-1",
      node_title: "Plugin A",
      status: "success",
      input_summary: "DOM input fills missing network input",
      cost_ms: 1234
    });
    expect(trace.node_logs[0]?.output_summary).toContain("network output wins");
    expect(trace.node_logs[0]?.output_summary).not.toContain("DOM output should lose");
    expect(trace.node_logs[0]?.evidence_refs).toEqual(
      expect.arrayContaining(["network.jsonl#0.response_body_excerpt_sanitized.data.traces[0]", "node-detail-panels.json#0"])
    );
    for (const field of ["node_logs.structured", "node_logs.status", "node_logs.cost_ms", "node_logs.output_summary"]) {
      expect(trace.missing_fields).not.toContain(field);
    }
  });

  it("does not match a generated span id to unrelated network node id", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_node_id_collision",
      trace_id: "trace_local_node_id_collision",
      workflow_url: "https://www.coze.cn/workflow/node-id-collision",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Node ID Collision Workflow",
      url_hint: "https://www.coze.cn/workflow/node-id-collision",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_title: "Plugin A",
        status: "success",
        output_summary: "canvas output",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      }
    ]);

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          node_id: "plugin-a-0",
          node_title: "Different Plugin",
          status: "success",
          output: { result: "network output" }
        }
      })}\n`,
      "utf8"
    );

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(2);
    expectUniqueSpanIds(trace);
    expect(trace.node_logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          span_id: "plugin-a-0-1",
          node_title: "Plugin A",
          evidence_refs: ["node-detail-panels.json#0"]
        }),
        expect.objectContaining({
          span_id: "plugin-a-0",
          node_title: "Different Plugin",
          evidence_refs: ["network.jsonl#0.response_body_excerpt_sanitized"]
        })
      ])
    );
  });

  it("uses title plus compatible order when duplicate titles exist", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_duplicate_titles",
      trace_id: "trace_local_duplicate_titles",
      workflow_url: "https://www.coze.cn/workflow/duplicate-titles",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Duplicate Titles Workflow",
      url_hint: "https://www.coze.cn/workflow/duplicate-titles",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_title: "Plugin A",
        status: "success",
        input_summary: "first input",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      },
      {
        node_title: "Plugin A",
        status: "success",
        input_summary: "second input",
        evidence_ref: "node-detail-panels.json#1",
        order: 1
      }
    ]);

    await fs.writeJson(path.join(dir, "node-panels.json"), [
      {
        node_title: "Plugin A",
        status: "success",
        output_summary: "second output",
        evidence_ref: "node-panels.json#1",
        order: 1
      }
    ]);

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(2);
    expect(trace.node_logs[0]).toMatchObject({
      node_title: "Plugin A",
      input_summary: "first input",
      output_summary: null
    });
    expect(trace.node_logs[0]?.evidence_refs).toEqual(["node-detail-panels.json#0"]);
    expect(trace.node_logs[1]).toMatchObject({
      node_title: "Plugin A",
      input_summary: "second input",
      output_summary: "second output"
    });
    expect(trace.node_logs[1]?.evidence_refs).toEqual(
      expect.arrayContaining(["node-detail-panels.json#1", "node-panels.json#1"])
    );
  });

  it("reports missing output summary for empty string evidence without meaningful DOM output", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_empty_output",
      trace_id: "trace_local_empty_output",
      workflow_url: "https://www.coze.cn/workflow/empty-output",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Empty Output Workflow",
      url_hint: "https://www.coze.cn/workflow/empty-output",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          node_id: "node-empty-output",
          node_title: "Plugin Empty Output",
          status: "success",
          output: "",
          output_data: ""
        }
      })}\n`,
      "utf8"
    );

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(1);
    expect(trace.node_logs[0]?.output_summary).toBeNull();
    expect(trace.missing_fields).toContain("node_logs.output_summary");
  });

  it("keeps duplicate title-only network evidence as separate nodes", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_duplicate_network_titles",
      trace_id: "trace_local_duplicate_network_titles",
      workflow_url: "https://www.coze.cn/workflow/duplicate-network-titles",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Duplicate Network Titles Workflow",
      url_hint: "https://www.coze.cn/workflow/duplicate-network-titles",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              { node_title: "Plugin A", status: "success", output: "first output" },
              { node_title: "Plugin A", status: "success", output: "second output" }
            ]
          }
        }
      })}\n`,
      "utf8"
    );

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(2);
    expect(trace.node_logs[0]).toMatchObject({ node_title: "Plugin A", output_summary: "first output" });
    expect(trace.node_logs[1]).toMatchObject({ node_title: "Plugin A", output_summary: "second output" });
  });

  it("does not merge records with conflicting non-null node ids by title and order", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_conflicting_node_ids",
      trace_id: "trace_local_conflicting_node_ids",
      workflow_url: "https://www.coze.cn/workflow/conflicting-node-ids",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Conflicting Node IDs Workflow",
      url_hint: "https://www.coze.cn/workflow/conflicting-node-ids",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          node_id: "node-a",
          node_title: "Plugin A",
          status: "success",
          output: "network output"
        }
      })}\n`,
      "utf8"
    );

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_id: "node-b",
        node_title: "Plugin A",
        status: "success",
        output_summary: "detail output",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      }
    ]);

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(2);
    expect(trace.node_logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ span_id: "node-a", output_summary: "network output" }),
        expect.objectContaining({ span_id: "node-b", output_summary: "detail output" })
      ])
    );
  });

  it("does not merge unrelated title-only evidence by order", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_unrelated_order",
      trace_id: "trace_local_unrelated_order",
      workflow_url: "https://www.coze.cn/workflow/unrelated-order",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Unrelated Order Workflow",
      url_hint: "https://www.coze.cn/workflow/unrelated-order",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              {
                node_title: "Network Plugin",
                status: "success",
                output: "network output"
              }
            ]
          }
        }
      })}\n`,
      "utf8"
    );

    await fs.writeJson(path.join(dir, "node-detail-panels.json"), [
      {
        node_title: "Detail Plugin",
        status: "success",
        input_summary: "detail input",
        evidence_ref: "node-detail-panels.json#0",
        order: 0
      }
    ]);

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(2);
    expect(trace.node_logs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ node_title: "Network Plugin", output_summary: "network output", input_summary: null }),
        expect.objectContaining({ node_title: "Detail Plugin", input_summary: "detail input", output_summary: null })
      ])
    );
  });


  it("reports missing structured and output logs for empty object and array evidence", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-normalizer-"));

    await fs.writeJson(path.join(dir, "run-meta.json"), {
      run_id: "run_local_empty_collection_outputs",
      trace_id: "trace_local_empty_collection_outputs",
      workflow_url: "https://www.coze.cn/workflow/empty-collection-outputs",
      status: "completed",
      started_at: "2026-04-28T00:00:00.000Z",
      ended_at: "2026-04-28T00:00:01.000Z"
    });

    await fs.writeJson(path.join(dir, "dom-summary.json"), {
      title: "Empty Collection Outputs Workflow",
      url_hint: "https://www.coze.cn/workflow/empty-collection-outputs",
      buttons: [],
      textareas: 0,
      editable_count: 0,
      possible_node_labels: [],
      visible_error_texts: []
    });

    await fs.writeFile(
      path.join(dir, "network.jsonl"),
      `${JSON.stringify({
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              { node_id: "node-empty-object", node_title: "Empty Object", status: "unknown", output: {} },
              { node_id: "node-empty-array", node_title: "Empty Array", status: "unknown", output: [] }
            ]
          }
        }
      })}\n`,
      "utf8"
    );

    const trace = await normalizeRawRun(dir, false);

    expect(trace.node_logs).toHaveLength(0);
    expect(trace.missing_fields).toContain("node_logs.structured");
  });
});
