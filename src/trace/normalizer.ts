import fs from "fs-extra";
import path from "node:path";
import { createSpanId } from "../utils/ids.js";
import { extractNetworkNodeEvidence, type NetworkNodeEvidence } from "./network-extractor.js";
import { sanitizeObject, sanitizeText } from "./sanitizer.js";
import { traceSchema, type TraceDocument } from "./schema.js";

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
  source_ranks: {
    node_title: number;
    node_type: number;
    status: number;
    input_summary: number;
    output_summary: number;
    error: number;
    cost_ms: number;
  };
}

interface EvidenceRecord {
  rank: number;
  node_id: string | null;
  node_title: string;
  node_type: string | null;
  status: NormalizedNodeRecord["status"];
  input_summary: string | null;
  output_summary: string | null;
  error: { message: string; code: string | null } | null;
  cost_ms: number | null;
  evidence_refs: string[];
  order: number;
  same_title_source_count: number;
}

const NETWORK_RANK = 3;
const DETAIL_RANK = 2;
const CANVAS_RANK = 1;
const VISIBLE_TEXT_RANK = 0;

export async function normalizeRawRun(runDir: string, includeRawEvidence: boolean): Promise<TraceDocument> {
  const meta = await fs.readJson(path.join(runDir, "run-meta.json"));
  const domSummary = await fs.readJson(path.join(runDir, "dom-summary.json")).catch(() => null);
  const visibleText = await fs.readFile(path.join(runDir, "visible_text.txt"), "utf8").catch(() => "");
  const panelRows = await fs.readJson(path.join(runDir, "node-panels.json")).catch(() => []);
  const detailPanelRows = await fs.readJson(path.join(runDir, "node-detail-panels.json")).catch(() => []);
  const networkRows = await readJsonLines(path.join(runDir, "network.jsonl"));

  const missingFields: string[] = [];
  const records: NormalizedNodeRecord[] = [];
  const networkNodeEvidence = extractNetworkNodeEvidence(networkRows);
  const networkEvidence = networkEvidenceRecords(networkNodeEvidence);
  const detailEvidence = panelEvidenceRecords(detailPanelRows, DETAIL_RANK, "node-detail-panels.json");
  const canvasEvidence = panelEvidenceRecords(panelRows, CANVAS_RANK, "node-panels.json");
  const structuredEvidenceCount = networkEvidence.filter(hasMeaningfulStructuredEvidence).length + detailEvidence.filter(hasMeaningfulStructuredEvidence).length;

  for (const evidence of networkEvidence) {
    mergeEvidence(records, evidence);
  }

  for (const evidence of detailEvidence) {
    mergeEvidence(records, evidence);
  }

  for (const evidence of canvasEvidence) {
    mergeEvidence(records, evidence);
  }

  if (records.length === 0 && visibleText) {
    mergeEvidence(records, visibleTextEvidenceRecord(visibleText, domSummary));
  }

  if (structuredEvidenceCount === 0) {
    missingFields.push("node_logs.structured");
  }

  const nodes = ensureUniqueSpanIds(records.sort((a, b) => a.order - b.order));
  if (nodes.length > 1) {
    missingFields.push("call_tree.parent_span_id");
  }
  if (nodes.length > 0 && nodes.every((node) => node.status === "unknown")) {
    missingFields.push("node_logs.status");
  }
  if (nodes.length > 0 && nodes.every((node) => node.cost_ms == null)) {
    missingFields.push("node_logs.cost_ms");
  }
  if (nodes.length > 0 && nodes.every((node) => !isMeaningfulText(node.output_summary))) {
    missingFields.push("node_logs.output_summary");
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

function networkEvidenceRecords(networkNodeEvidence: NetworkNodeEvidence[]): EvidenceRecord[] {
  const sameTitleCounts = new Map<string, number>();
  for (const evidence of networkNodeEvidence) {
    const normalizedTitle = normalizeTitle(evidence.node_title);
    if (normalizedTitle) sameTitleCounts.set(normalizedTitle, (sameTitleCounts.get(normalizedTitle) ?? 0) + 1);
  }

  return networkNodeEvidence.map((evidence) => ({
    rank: NETWORK_RANK,
    node_id: evidence.node_id,
    node_title: evidence.node_title,
    node_type: null,
    status: normalizeStatus(evidence.status),
    input_summary: summarizeValue(evidence.input),
    output_summary: summarizeValue(evidence.output),
    error: evidence.error,
    cost_ms: evidence.cost_ms,
    evidence_refs: [evidence.evidence_ref],
    order: evidence.order,
    same_title_source_count: sameTitleCounts.get(normalizeTitle(evidence.node_title)) ?? 1
  }));
}

function panelEvidenceRecords(rows: unknown, rank: number, fallbackFileName: string): EvidenceRecord[] {
  if (!Array.isArray(rows)) return [];

  const sameTitleCounts = countNormalizedTitles(rows);
  return rows.map((panel, order) => {
    const raw = isRecord(panel) ? panel : {};
    const nodeTitle = sanitizeText(primitiveToString(raw.node_title) ?? `Node ${order + 1}`, 300) ?? `Node ${order + 1}`;
    const errorMessage = sanitizeText(primitiveToString(raw.error_message));
    const evidenceRef = primitiveToString(raw.evidence_ref) ?? `${fallbackFileName}#${order}`;

    return {
      rank,
      node_id: primitiveToString(raw.node_id),
      node_title: nodeTitle,
      node_type: null,
      status: normalizeStatus(raw.status),
      input_summary: sanitizeText(primitiveToString(raw.input_summary)),
      output_summary: sanitizeText(primitiveToString(raw.output_summary)),
      error: errorMessage ? { message: errorMessage, code: null } : null,
      cost_ms: typeof raw.cost_ms === "number" && Number.isFinite(raw.cost_ms) ? raw.cost_ms : null,
      evidence_refs: [evidenceRef],
      order: typeof raw.order === "number" && Number.isInteger(raw.order) && raw.order >= 0 ? raw.order : order,
      same_title_source_count: sameTitleCounts.get(normalizeTitle(nodeTitle)) ?? 1
    };
  });
}

function visibleTextEvidenceRecord(visibleText: string, domSummary: { possible_node_labels?: unknown } | null): EvidenceRecord {
  const title = Array.isArray(domSummary?.possible_node_labels) && typeof domSummary.possible_node_labels[0] === "string"
    ? domSummary.possible_node_labels[0]
    : "Visible Text Node";

  return {
    rank: VISIBLE_TEXT_RANK,
    node_id: null,
    node_title: sanitizeText(title, 300) ?? "Visible Text Node",
    node_type: "unknown",
    status: /failed|失败/i.test(visibleText) ? "failed" : "unknown",
    input_summary: null,
    output_summary: sanitizeText(visibleText),
    error: /failed|失败/i.test(visibleText) ? { message: sanitizeText(visibleText) ?? "", code: null } : null,
    cost_ms: null,
    evidence_refs: ["visible_text.txt"],
    order: 0,
    same_title_source_count: 1
  };
}

function mergeEvidence(records: NormalizedNodeRecord[], evidence: EvidenceRecord): void {
  const existing = findMatchingRecord(records, evidence);
  if (!existing) {
    records.push(createRecord(evidence));
    return;
  }

  if (!existing.node_id && evidence.node_id) {
    existing.node_id = evidence.node_id;
    existing.span_id = createSpanId(existing.node_title, existing.order, evidence.node_id);
  }

  mergeField(existing, "node_title", evidence.node_title, evidence.rank, (value) => isKnownText(value));
  mergeField(existing, "node_type", evidence.node_type ?? inferNodeType(evidence.node_title), evidence.rank, (value) => isKnownText(value) && value !== "unknown");
  mergeField(existing, "status", evidence.status, evidence.rank, (value) => value !== "unknown");
  mergeField(existing, "input_summary", evidence.input_summary, evidence.rank, isKnownText);
  mergeField(existing, "output_summary", evidence.output_summary, evidence.rank, isKnownText);
  mergeField(existing, "error", evidence.error, evidence.rank, (value) => value != null);
  mergeField(existing, "cost_ms", evidence.cost_ms, evidence.rank, (value) => value != null);
  existing.order = Math.min(existing.order, evidence.order);

  for (const evidenceRef of evidence.evidence_refs) {
    if (!existing.evidence_refs.includes(evidenceRef)) existing.evidence_refs.push(evidenceRef);
  }
}

function findMatchingRecord(records: NormalizedNodeRecord[], evidence: EvidenceRecord): NormalizedNodeRecord | undefined {
  if (evidence.node_id) {
    const byNodeId = records.find((record) => record.node_id != null && record.node_id === evidence.node_id);
    if (byNodeId) return byNodeId;
  }

  const normalizedTitle = normalizeTitle(evidence.node_title);
  if (normalizedTitle) {
    const sameTitleRecords = records.filter(
      (record) => normalizeTitle(record.node_title) === normalizedTitle && !(record.node_id && evidence.node_id && record.node_id !== evidence.node_id)
    );
    if (sameTitleRecords.length > 0) {
      const sameTitleAndOrder = sameTitleRecords.find((record) => record.order === evidence.order);
      if (sameTitleAndOrder) return sameTitleAndOrder;
      if (sameTitleRecords.length === 1 && evidence.same_title_source_count === 1) return sameTitleRecords[0];
      return undefined;
    }
  }

  return undefined;
}

function ensureUniqueSpanIds(records: NormalizedNodeRecord[]): NormalizedNodeRecord[] {
  const realSpanIds = new Set(records.filter((record) => record.node_id && record.span_id === record.node_id).map((record) => record.span_id));
  const used = new Set<string>();

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record) continue;

    if (record.node_id && record.span_id === record.node_id && !used.has(record.span_id)) {
      used.add(record.span_id);
      continue;
    }

    const baseSpanId = record.span_id;
    let nextSpanId = baseSpanId;
    if (used.has(nextSpanId) || realSpanIds.has(nextSpanId)) {
      let suffix = 1;
      do {
        nextSpanId = `${baseSpanId}-${suffix}`;
        suffix += 1;
      } while (used.has(nextSpanId) || realSpanIds.has(nextSpanId));
      record.span_id = nextSpanId;
    }
    used.add(record.span_id);
  }

  return records;
}

function createRecord(evidence: EvidenceRecord): NormalizedNodeRecord {
  const order = evidence.order;
  const spanId = createSpanId(evidence.node_title, order, evidence.node_id);
  return {
    span_id: spanId,
    node_id: evidence.node_id,
    node_title: evidence.node_title,
    node_type: evidence.node_type ?? inferNodeType(evidence.node_title),
    status: evidence.status,
    input_summary: evidence.input_summary,
    output_summary: evidence.output_summary,
    error: evidence.error,
    cost_ms: evidence.cost_ms,
    evidence_refs: [...new Set(evidence.evidence_refs)],
    order,
    source_ranks: {
      node_title: evidence.rank,
      node_type: evidence.rank,
      status: evidence.rank,
      input_summary: evidence.rank,
      output_summary: evidence.rank,
      error: evidence.rank,
      cost_ms: evidence.rank
    }
  };
}

function mergeField<K extends keyof NormalizedNodeRecord["source_ranks"]>(
  record: NormalizedNodeRecord,
  field: K,
  value: NormalizedNodeRecord[K],
  rank: number,
  isMeaningful: (value: NormalizedNodeRecord[K]) => boolean
): void {
  if (!isMeaningful(value)) return;

  const currentValue = record[field];
  const currentRank = record.source_ranks[field];
  if (rank > currentRank || !isMeaningful(currentValue)) {
    record[field] = value;
    record.source_ranks[field] = rank;
  }
}

function normalizeStatus(value: unknown): NormalizedNodeRecord["status"] {
  const text = String(value ?? "unknown").toLowerCase();
  if (text.includes("success") || text.includes("succeeded") || text.includes("成功")) return "success";
  if (text.includes("failed") || text.includes("failure") || text.includes("error") || text.includes("失败")) return "failed";
  if (text.includes("skipped") || text.includes("skip") || text.includes("跳过")) return "skipped";
  if (text.includes("running") || text.includes("pending") || text.includes("运行中")) return "running";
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
  if (!hasMeaningfulEvidenceValue(value)) return null;
  const summary = typeof value === "string" ? sanitizeText(value) : sanitizeText(JSON.stringify(sanitizeObject(value)));
  return isMeaningfulText(summary) ? summary : null;
}

function hasMeaningfulEvidenceValue(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

function hasMeaningfulStructuredEvidence(evidence: EvidenceRecord): boolean {
  return evidence.status !== "unknown" ||
    isMeaningfulText(evidence.input_summary) ||
    isMeaningfulText(evidence.output_summary) ||
    evidence.error != null ||
    evidence.cost_ms != null;
}

function isMeaningfulText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function isKnownText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim().toLowerCase() !== "unknown";
}

function countNormalizedTitles(rows: unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  rows.forEach((row, order) => {
    const raw = isRecord(row) ? row : {};
    const title = sanitizeText(primitiveToString(raw.node_title) ?? `Node ${order + 1}`, 300) ?? `Node ${order + 1}`;
    const normalizedTitle = normalizeTitle(title);
    if (normalizedTitle) counts.set(normalizedTitle, (counts.get(normalizedTitle) ?? 0) + 1);
  });
  return counts;
}

function normalizeTitle(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function primitiveToString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

async function readJsonLines(filePath: string): Promise<Array<Record<string, unknown>>> {
  const content = await fs.readFile(filePath, "utf8").catch(() => "");
  return content
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
