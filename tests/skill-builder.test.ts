import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSkillDraft } from "../src/skill/builder.js";
import type { TraceDocument } from "../src/trace/schema.js";

const sampleTrace: TraceDocument = {
  schema_version: "1.0",
  trace_id: "trace_local_skill",
  source: "local_browser",
  workflow: { name: "Skill Demo", url: "https://www.coze.cn/workflow/skill", workflow_id: null, space_id: null },
  run: { run_id: "run_local_skill", status: "failed", started_at: "2026-04-28T00:00:00.000Z", ended_at: "2026-04-28T00:00:02.000Z", duration_ms: 2000 },
  input: { summary: null, redacted: true },
  call_tree: [{ span_id: "node-1", parent_span_id: null, node_title: "Plugin A", node_type: "plugin", order: 0 }],
  node_logs: [{ span_id: "node-1", node_title: "Plugin A", node_type: "plugin", status: "failed", input_summary: null, output_summary: null, error: { message: "missing field: query", code: null }, cost_ms: 3200, evidence_refs: ["network.jsonl#0"] }],
  final_output_summary: null,
  diagnostics: { failed_node_ids: ["node-1"], slow_node_ids: ["node-1"], missing_inputs: [], suspected_root_cause: "Plugin A 首次失败" },
  missing_fields: []
};

describe("buildSkillDraft", () => {
  it("creates SKILL.md, references, and a zip archive", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-skill-"));
    const result = await buildSkillDraft({
      traces: [sampleTrace],
      skillName: "coze-workflow-debugger",
      outputRootDir: outputDir,
      includeDomMapping: true,
      includeDiagnosisPlaybook: true
    });

    expect(result.generated_files).toContain("SKILL.md");
    expect(result.generated_files).toContain("references/trace_schema.md");
    expect(await fs.pathExists(result.skill_zip)).toBe(true);
  });
});
