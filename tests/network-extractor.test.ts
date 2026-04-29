import { describe, expect, it } from "vitest";
import { extractNetworkNodeEvidence } from "../src/trace/network-extractor.js";

describe("extractNetworkNodeEvidence", () => {
  it("extracts nested node execution records from trace arrays", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              {
                nodeId: "node-a",
                nodeName: "Plugin A",
                execute_status: "success",
                inputs: { query: "hello" },
                outputs: { answer: "ok" },
                time_cost: 1.25
              },
              {
                node_id: "node-b",
                title: "LLM B",
                state: "failed",
                error_info: { message: "missing field", code: "BadRequest" },
                duration_ms: 3200
              }
            ]
          }
        }
      }
    ];

    const evidence = extractNetworkNodeEvidence(rows);

    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toEqual({
      node_id: "node-a",
      node_title: "Plugin A",
      status: "success",
      input: { query: "hello" },
      output: { answer: "ok" },
      error: null,
      cost_ms: 1250,
      evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized.data.traces[0]",
      order: 0
    });
    expect(evidence[1]).toEqual({
      node_id: "node-b",
      node_title: "LLM B",
      status: "failed",
      input: undefined,
      output: undefined,
      error: { message: "missing field", code: "BadRequest" },
      cost_ms: 3200,
      evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized.data.traces[1]",
      order: 1
    });
  });

  it("rejects workflow metadata objects without execution signals", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          workflow_id: "workflow-1",
          workflow_name: "Customer Support Flow",
          creator: { name: "Example User" }
        }
      }
    ];

    expect(extractNetworkNodeEvidence(rows)).toEqual([]);
  });

  it("extracts execute_result records and normalizes string errors", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          execute_result: {
            node_key: "node-c",
            name: "Code Node",
            run_status: "failed",
            input_data: { value: "bad" },
            output_data: { value: null },
            err: "boom",
            elapsed_ms: 42
          }
        }
      }
    ];

    const evidence = extractNetworkNodeEvidence(rows);

    expect(evidence).toEqual([
      {
        node_id: "node-c",
        node_title: "Code Node",
        status: "failed",
        input: { value: "bad" },
        output: { value: null },
        error: { message: "boom", code: null },
        cost_ms: 42,
        evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized.execute_result",
        order: 0
      }
    ]);
  });

  it("does not recurse into node input output or error payloads as separate nodes", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          data: {
            traces: [
              {
                node_id: "node-a",
                node_title: "Plugin A",
                status: "success",
                output: { name: "Business Payload", status: "success" },
                input: { title: "Input Payload", status: "success" },
                error: { message: "", details: [{ name: "Nested Error Payload", status: "success" }] }
              }
            ]
          }
        }
      }
    ];

    const evidence = extractNetworkNodeEvidence(rows);

    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      node_id: "node-a",
      node_title: "Plugin A",
      status: "success",
      output: { name: "Business Payload", status: "success" }
    });
  });
  it("rejects static title and success status outside execution paths", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          data: {
            records: [
              {
                title: "Published Workflow",
                name: "Customer Support Flow",
                status: "success"
              }
            ]
          }
        }
      }
    ];

    expect(extractNetworkNodeEvidence(rows)).toEqual([]);
  });

  it("does not treat empty error objects as execution signals", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          node_id: "node-a",
          node_title: "Plugin A",
          error: {}
        }
      }
    ];

    expect(extractNetworkNodeEvidence(rows)).toEqual([]);
  });

  it("ignores semantically empty error objects unless another signal exists", () => {
    const rows: Array<Record<string, unknown>> = [
      { response_body_excerpt_sanitized: { node_id: "node-empty-message", node_title: "Plugin A", error: { message: "" } } },
      { response_body_excerpt_sanitized: { node_id: "node-null-code", node_title: "Plugin B", error: { code: null } } },
      { response_body_excerpt_sanitized: { node_id: "node-empty-details", node_title: "Plugin C", error: { details: [] } } }
    ];

    expect(extractNetworkNodeEvidence(rows)).toEqual([]);
  });
  it("extracts node id records with empty error objects when another meaningful execution signal exists", () => {
    const rows: Array<Record<string, unknown>> = [
      {
        response_body_excerpt_sanitized: {
          node_id: "node-a",
          node_title: "Plugin A",
          status: "failed",
          error: {}
        }
      }
    ];

    expect(extractNetworkNodeEvidence(rows)).toEqual([
      {
        node_id: "node-a",
        node_title: "Plugin A",
        status: "failed",
        input: undefined,
        output: undefined,
        error: null,
        cost_ms: null,
        evidence_ref: "network.jsonl#0.response_body_excerpt_sanitized",
        order: 0
      }
    ]);
  });
});
