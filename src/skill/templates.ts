import type { TraceDocument } from "../trace/schema.js";

export function buildSkillMarkdown(): string {
  return `---
name: coze-workflow-debugger
description: debug coze workflows from traces captured by a local mcp server. use when the user asks to run, inspect, extract, normalize, or analyze coze workflow node logs, call trees, debug panels, browser-captured workflow runs, node inputs/outputs, plugin failures, prompt issues, routing issues, or workflow execution errors.
---

# 使用流程
1. 先运行 run_coze_workflow_debug
2. 再运行 extract_coze_trace
3. 再运行 analyze_coze_trace
4. 如需沉淀经验，再运行 build_coze_debug_skill

# 安全规则
- 不要索要 Coze 密码
- 不要暴露 Cookie、Token、Authorization header
- 不要绕过 CAPTCHA、2FA、风控或平台限制
- trace 不完整时必须说明缺失字段

# 输出调试报告格式
- 结论
- 调用树
- 关键证据
- 根因分析
- 修复建议
- 性能观察
- 缺失信息
`;
}

export function buildTraceSchemaReference(): string {
  return `# trace_schema\n\n标准 trace_json 结构如下：\n\n- schema_version\n- trace_id\n- source\n- workflow\n- run\n- input\n- call_tree\n- node_logs\n- final_output_summary\n- diagnostics\n- missing_fields\n`;
}

export function buildDiagnosisPlaybook(): string {
  return `# diagnosis_playbook\n\n- plugin/api 节点失败诊断\n- llm 节点失败诊断\n- condition/router 节点失败诊断\n- knowledge 节点失败诊断\n- performance 诊断\n- incomplete_trace 处理规则\n`;
}

export function buildDomMappingReference(traces: TraceDocument[]): string {
  const titles = [...new Set(traces.flatMap((trace) => trace.call_tree.map((node) => node.node_title)))];
  return `# coze_dom_mapping\n\n以下映射来自本次 trace 观察，均为 heuristic，不保证长期稳定。\n\n${titles.map((title) => `- ${title}`).join("\n")}`;
}

export function buildNetworkMappingReference(traces: TraceDocument[]): string {
  const refs = [...new Set(traces.flatMap((trace) => trace.node_logs.flatMap((node) => node.evidence_refs)))];
  return `# network_event_mapping\n\nbrowser-observed, not official contract\n\n${refs.map((ref) => `- ${ref}`).join("\n")}`;
}

export function buildOutputReportTemplate(): string {
  return `# 输出报告模板\n\n## 结论\n## 调用树\n## 关键证据\n## 根因分析\n## 修复建议\n## 性能观察\n## 缺失信息\n`;
}
