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
