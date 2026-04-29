import { sanitizeObject, sanitizeText } from "./sanitizer.js";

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

const ID_KEYS = ["node_id", "nodeId", "node_key", "nodeKey", "span_id", "spanId"] as const;
const TITLE_KEYS = ["node_title", "nodeTitle", "node_name", "nodeName", "name", "title"] as const;
const STATUS_KEYS = ["status", "execute_status", "executeStatus", "run_status", "runStatus", "state"] as const;
const INPUT_KEYS = ["input", "inputs", "input_data", "inputData", "input_value", "inputValue"] as const;
const OUTPUT_KEYS = ["output", "outputs", "output_data", "outputData", "result", "response"] as const;
const ERROR_KEYS = ["error", "err", "error_info", "errorInfo", "exception"] as const;
const EVIDENCE_VALUE_KEYS = new Set<string>([
  ...INPUT_KEYS,
  ...OUTPUT_KEYS,
  ...ERROR_KEYS
]);
const MS_DURATION_KEYS = ["cost_ms", "costMs", "duration_ms", "durationMs", "elapsed_ms", "elapsedMs", "latency_ms", "latencyMs"] as const;
const SECONDISH_DURATION_KEYS = ["time_cost", "timeCost", "cost", "duration", "elapsed", "latency"] as const;

interface AliasHit {
  key: string;
  value: unknown;
}

export function extractNetworkNodeEvidence(rows: Array<Record<string, unknown>>): NetworkNodeEvidence[] {
  const evidence: NetworkNodeEvidence[] = [];

  rows.forEach((row, rowIndex) => {
    walkValue(
      row.response_body_excerpt_sanitized,
      `network.jsonl#${rowIndex}.response_body_excerpt_sanitized`,
      evidence
    );
  });

  return evidence;
}

function walkValue(value: unknown, path: string, evidence: NetworkNodeEvidence[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkValue(item, `${path}[${index}]`, evidence));
    return;
  }

  if (!isRecord(value)) return;

  const nodeEvidence = toNetworkNodeEvidence(value, path, evidence.length);
  if (nodeEvidence) evidence.push(nodeEvidence);

  for (const [key, nested] of Object.entries(value)) {
    if (EVIDENCE_VALUE_KEYS.has(key)) continue;
    if (isRecord(nested) || Array.isArray(nested)) {
      walkValue(nested, appendPath(path, key), evidence);
    }
  }
}

function toNetworkNodeEvidence(record: Record<string, unknown>, evidenceRef: string, order: number): NetworkNodeEvidence | null {
  const idHit = findFirstAlias(record, ID_KEYS);
  const titleHit = findFirstAlias(record, TITLE_KEYS);
  const id = primitiveToString(idHit?.value);
  const title = primitiveToString(titleHit?.value);

  if (!id && !title) return null;

  const status = findFirstAlias(record, STATUS_KEYS);
  const input = findFirstAlias(record, INPUT_KEYS);
  const output = findFirstAlias(record, OUTPUT_KEYS);
  const error = findFirstAlias(record, ERROR_KEYS);
  const costMs = extractCostMs(record);

  if (!hasExecutionSignal(record, evidenceRef, { hasNodeSpecificIdentity: Boolean(idHit), status, input, output, error, costMs })) return null;

  return {
    node_id: id,
    node_title: title ?? id ?? "Unknown Node",
    status: status?.value,
    input: input ? sanitizeEvidenceValue(input.value) : undefined,
    output: output ? sanitizeEvidenceValue(output.value) : undefined,
    error: error ? normalizeError(error.value) : null,
    cost_ms: costMs,
    evidence_ref: evidenceRef,
    order
  };
}

function hasExecutionSignal(
  record: Record<string, unknown>,
  evidenceRef: string,
  signal: {
    hasNodeSpecificIdentity: boolean;
    status: AliasHit | undefined;
    input: AliasHit | undefined;
    output: AliasHit | undefined;
    error: AliasHit | undefined;
    costMs: number | null;
  }
): boolean {
  const status = normalizeExecutionStatus(signal.status?.value);
  const normalizedError = signal.error ? normalizeError(signal.error.value) : null;
  const error = normalizedError != null;
  const duration = signal.costMs != null;
  const executionContainer = isExecutionPath(evidenceRef) || hasExecutionKey(record);
  const output = signal.output ? hasMeaningfulEvidenceValue(signal.output.value) : false;
  const input = signal.input ? hasMeaningfulEvidenceValue(signal.input.value) : false;

  if (!signal.hasNodeSpecificIdentity && !executionContainer) return false;
  if (status || error || duration) return true;
  if (!executionContainer) return false;
  return output || input;
}

function normalizeExecutionStatus(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (["success", "succeeded", "failed", "failure", "error", "skipped", "skip", "running", "pending"].some((token) => text.includes(token))) return text;
  if (["成功", "失败", "错误", "跳过", "运行中"].some((token) => value.includes(token))) return text;
  return null;
}

function isExecutionPath(path: string): boolean {
  return /(?:execute|execution|trace|span|log|run_result|node_result|debug)/i.test(path);
}

function hasExecutionKey(record: Record<string, unknown>): boolean {
  return Object.keys(record).some((key) => /(?:execute|execution|trace|span|log|run_result|node_result|debug)/i.test(key));
}

function hasMeaningfulEvidenceValue(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

function hasMeaningfulSignalValue(value: unknown): boolean {
  return hasMeaningfulEvidenceValue(value);
}

function extractCostMs(record: Record<string, unknown>): number | null {
  const msDuration = findFirstAlias(record, MS_DURATION_KEYS);
  if (msDuration) return parseDurationMs(msDuration.value, "ms");

  const secondishDuration = findFirstAlias(record, SECONDISH_DURATION_KEYS);
  if (secondishDuration) return parseDurationMs(secondishDuration.value, "secondish");

  return null;
}

function parseDurationMs(value: unknown, kind: "ms" | "secondish"): number | null {
  if (typeof value === "number") {
    return normalizeDurationNumber(value, kind, null);
  }

  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const numeric = Number(trimmed.match(/-?\d+(?:\.\d+)?/)?.[0]);
  if (!Number.isFinite(numeric)) return null;

  const lower = trimmed.toLowerCase();
  const unit = lower.includes("ms") || trimmed.includes("毫秒") ? "ms" : hasSecondUnit(trimmed, lower) ? "s" : null;

  return normalizeDurationNumber(numeric, kind, unit);
}

function normalizeDurationNumber(value: number, kind: "ms" | "secondish", unit: "ms" | "s" | null): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  if (unit === "ms") return value;
  if (unit === "s") return value * 1000;
  return kind === "secondish" && value < 1000 ? value * 1000 : value;
}

function hasSecondUnit(original: string, lower: string): boolean {
  return original.includes("秒") || /\bsec(?:ond)?s?\b/.test(lower) || /\d\s*s\b/.test(lower);
}

function normalizeError(value: unknown): { message: string; code: string | null } | null {
  if (!hasMeaningfulEvidenceValue(value)) return null;

  if (!isRecord(value)) {
    const message = sanitizeText(String(value));
    return message ? { message, code: null } : null;
  }

  const sanitized = sanitizeObject(value);
  if (!isRecord(sanitized) || !hasMeaningfulErrorObject(sanitized)) return null;

  const messageValue = sanitized.message;
  const message = sanitizeText(
    typeof messageValue === "string" && messageValue.trim().length > 0 ? messageValue : safeJsonStringify(sanitized)
  );
  if (!message) return null;

  return {
    message,
    code: primitiveToString(sanitized.code)
  };
}

function hasMeaningfulErrorObject(value: Record<string, unknown>): boolean {
  return Object.values(value).some(hasMeaningfulEvidenceValue);
}

function sanitizeEvidenceValue(value: unknown): unknown {
  return sanitizeObject(value);
}

function findFirstAlias(record: Record<string, unknown>, keys: readonly string[]): AliasHit | undefined {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      return { key, value: record[key] };
    }
  }
  return undefined;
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

function appendPath(path: string, key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
