import fs from "fs-extra";
import path from "node:path";
import { guessLoggedIn, openPage } from "../browser/session.js";
import { runWorkflowDebug } from "../coze/runner.js";
import { buildSkillDraft } from "../skill/builder.js";
import { analyzeTrace } from "../trace/analyzer.js";
import { normalizeRawRun } from "../trace/normalizer.js";
import { loadTrace, saveTrace } from "../trace/store.js";
import { getRawRunDir, getTracesDir } from "../utils/paths.js";

export async function openCozeTool(input: { url: string; headed: boolean }) {
  const page = await openPage(input.url, input.headed);
  const loggedIn = await guessLoggedIn(page);
  return {
    ok: true,
    current_url: page.url(),
    logged_in_guess: loggedIn,
    message: loggedIn ? "浏览器已打开，检测到可能已登录。" : "浏览器已打开，如未登录请在页面中手动登录。"
  };
}

export async function runCozeWorkflowDebugTool(input: {
  workflow_url: string;
  parameters?: Record<string, unknown>;
  headed: boolean;
  capture_network: boolean;
  capture_screenshots: boolean;
  max_wait_ms: number;
}) {
  return runWorkflowDebug(input);
}

export async function extractCozeTraceTool(input: { run_id: string; include_raw_evidence: boolean }) {
  const trace = await normalizeRawRun(getRawRunDir(input.run_id), input.include_raw_evidence);
  const tracePath = await saveTrace(trace);
  return {
    ok: true,
    trace_id: trace.trace_id,
    trace,
    missing_fields: trace.missing_fields,
    message: `已提取 trace 并保存到 ${tracePath}`
  };
}

export async function analyzeCozeTraceTool(input: { trace_id: string; focus: "all" | "root_cause" | "performance" | "prompt" | "plugin" | "routing" }) {
  const trace = await loadTrace(input.trace_id);
  return analyzeTrace(trace, input.focus);
}

export async function listCozeTracesTool(input: { limit: number; workflow_name?: string }) {
  const files = (await fs.readdir(getTracesDir()).catch(() => [])).filter((file) => file.endsWith(".json")).sort().reverse();
  const traces: Array<{ trace_id: string; workflow_name: string | null; status: string; created_at: string; failed_node_count: number }> = [];

  for (const file of files.slice(0, input.limit)) {
    const trace = await fs.readJson(path.join(getTracesDir(), file));
    if (input.workflow_name && trace.workflow?.name !== input.workflow_name) continue;
    traces.push({
      trace_id: trace.trace_id,
      workflow_name: trace.workflow?.name ?? null,
      status: trace.run?.status ?? "unknown",
      created_at: trace.run?.started_at ?? "",
      failed_node_count: Array.isArray(trace.diagnostics?.failed_node_ids) ? trace.diagnostics.failed_node_ids.length : 0
    });
  }

  return { ok: true, traces };
}

export async function getCozeTraceTool(input: { trace_id: string }) {
  return { ok: true, trace: await loadTrace(input.trace_id) };
}

export async function buildCozeDebugSkillTool(input: {
  trace_ids: string[];
  skill_name: string;
  include_dom_mapping: boolean;
  include_diagnosis_playbook: boolean;
}) {
  const traces = await Promise.all(input.trace_ids.map((traceId) => loadTrace(traceId)));
  return buildSkillDraft({
    traces,
    skillName: input.skill_name,
    includeDomMapping: input.include_dom_mapping,
    includeDiagnosisPlaybook: input.include_diagnosis_playbook
  });
}
