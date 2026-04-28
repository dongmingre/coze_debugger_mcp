import fs from "fs-extra";
import path from "node:path";
import { createSpanId } from "../utils/ids.js";
import { sanitizeObject, sanitizeText } from "./sanitizer.js";
import { traceSchema, type TraceDocument } from "./schema.js";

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
