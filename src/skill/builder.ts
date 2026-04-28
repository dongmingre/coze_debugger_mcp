import fs from "fs-extra";
import path from "node:path";
import type { TraceDocument } from "../trace/schema.js";
import { writePrettyJson } from "../utils/json.js";
import { getSkillsDir } from "../utils/paths.js";
import {
  buildDiagnosisPlaybook,
  buildDomMappingReference,
  buildNetworkMappingReference,
  buildOutputReportTemplate,
  buildSkillMarkdown,
  buildTraceSchemaReference
} from "./templates.js";
import { zipDirectory } from "./packager.js";

export interface BuildSkillDraftInput {
  traces: TraceDocument[];
  skillName: string;
  outputRootDir?: string;
  includeDomMapping: boolean;
  includeDiagnosisPlaybook: boolean;
}

export interface BuildSkillDraftResult {
  ok: boolean;
  skill_dir: string;
  skill_zip: string;
  generated_files: string[];
  message: string;
}

export async function buildSkillDraft(input: BuildSkillDraftInput): Promise<BuildSkillDraftResult> {
  const root = input.outputRootDir ?? getSkillsDir();
  const skillDir = path.join(root, input.skillName);
  const generatedFiles = [
    "SKILL.md",
    "agents/openai.yaml",
    "references/trace_schema.md",
    "references/network_event_mapping.md",
    "references/output_report_template.md",
    "scripts/normalize_trace.py",
    "scripts/redact_trace.py",
    "scripts/detect_failures.py"
  ];

  if (input.includeDiagnosisPlaybook) generatedFiles.push("references/diagnosis_playbook.md");
  if (input.includeDomMapping) generatedFiles.push("references/coze_dom_mapping.md");

  await fs.ensureDir(path.join(skillDir, "agents"));
  await fs.ensureDir(path.join(skillDir, "references"));
  await fs.ensureDir(path.join(skillDir, "scripts"));

  await fs.outputFile(path.join(skillDir, "SKILL.md"), buildSkillMarkdown(), "utf8");
  await fs.outputFile(path.join(skillDir, "agents", "openai.yaml"), "name: coze-workflow-debugger\n", "utf8");
  await fs.outputFile(path.join(skillDir, "references", "trace_schema.md"), buildTraceSchemaReference(), "utf8");
  await fs.outputFile(path.join(skillDir, "references", "network_event_mapping.md"), buildNetworkMappingReference(input.traces), "utf8");
  await fs.outputFile(path.join(skillDir, "references", "output_report_template.md"), buildOutputReportTemplate(), "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "normalize_trace.py"), "def normalize_trace(trace):\n    return trace\n", "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "redact_trace.py"), "def redact_trace(trace):\n    return trace\n", "utf8");
  await fs.outputFile(path.join(skillDir, "scripts", "detect_failures.py"), "def detect_failures(trace):\n    return [node for node in trace.get('node_logs', []) if node.get('status') == 'failed']\n", "utf8");

  if (input.includeDiagnosisPlaybook) {
    await fs.outputFile(path.join(skillDir, "references", "diagnosis_playbook.md"), buildDiagnosisPlaybook(), "utf8");
  }

  if (input.includeDomMapping) {
    await fs.outputFile(path.join(skillDir, "references", "coze_dom_mapping.md"), buildDomMappingReference(input.traces), "utf8");
  }

  await writePrettyJson(path.join(skillDir, "traces.snapshot.json"), input.traces);

  const skillZip = path.join(root, `${input.skillName}.zip`);
  await zipDirectory(skillDir, skillZip);

  return {
    ok: true,
    skill_dir: skillDir,
    skill_zip: skillZip,
    generated_files: generatedFiles,
    message: "已生成 Skill 草稿并完成打包。"
  };
}
