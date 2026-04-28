import type { TraceDocument } from "./schema.js";

export type AnalyzeFocus = "all" | "root_cause" | "performance" | "prompt" | "plugin" | "routing";

export interface AnalyzeTraceResult {
  ok: boolean;
  report_markdown: string;
  root_cause: string | null;
  failed_node: string | null;
  confidence: "low" | "medium" | "high";
  recommendations: string[];
}

export function analyzeTrace(trace: TraceDocument, focus: AnalyzeFocus): AnalyzeTraceResult {
  const failedNode = trace.node_logs.find((node) => node.status === "failed") ?? null;
  const slowNodes = [...trace.node_logs].filter((node) => (node.cost_ms ?? 0) > 0).sort((a, b) => (b.cost_ms ?? 0) - (a.cost_ms ?? 0));
  const recommendations: string[] = [];

  let rootCause: string | null = null;
  let confidence: AnalyzeTraceResult["confidence"] = "low";

  if (failedNode) {
    rootCause = `${failedNode.node_title} 首次失败，证据来自 ${failedNode.evidence_refs.join(", ")}`;
    confidence = failedNode.error ? "high" : "medium";

    if (failedNode.node_type.includes("plugin")) {
      recommendations.push("检查 plugin/api 节点输入字段是否缺失，尤其是必填 query、id、type 等参数。");
      if ((failedNode.input_summary ?? "").includes("空")) {
        recommendations.push("为 plugin 节点增加输入变量兜底，避免空字符串或 null 直接下发。");
      }
      if ((failedNode.cost_ms ?? 0) >= 3000) {
        recommendations.push("该 plugin 节点耗时偏高，检查是否接近超时或等待外部服务响应。");
      }
    }

    if (failedNode.node_type.includes("llm")) {
      recommendations.push("检查 prompt/input 是否为空，并加强结构化输出约束。");
    }

    if (failedNode.node_type.includes("condition")) {
      recommendations.push("检查条件字段是否存在，确认枚举值、布尔值、字符串类型符合分支判断预期。");
    }

    if (failedNode.node_type.includes("knowledge")) {
      recommendations.push("检查知识库 query 是否为空、过短或过宽，并确认召回结果是否为空。");
    }
  } else {
    recommendations.push("证据不足：本次 trace 未出现明确 failed 节点，优先补充结构化 network 或节点面板证据。");
  }

  const missingInfo = trace.missing_fields.length > 0 ? trace.missing_fields.join(", ") : "无";
  const tree = trace.call_tree.map((node, index) => `${index === 0 ? "└─" : "  └─"} ${node.node_title} [${node.node_type}]`).join("\n");
  const evidenceRows = trace.node_logs
    .map((node) => `| ${node.node_title} | ${node.status} | ${node.evidence_refs.join(", ")} | ${node.error?.message ?? "未能从本次 trace 中确认"} |`)
    .join("\n");
  const performanceBlock = slowNodes.length ? slowNodes.map((node) => `- ${node.node_title}: ${node.cost_ms ?? 0}ms`).join("\n") : "- 未能从本次 trace 中确认慢节点";

  const report = `# Coze 工作流调试报告

## 结论
- 运行状态：${trace.run.status}
- 根因类型：${failedNode?.node_type ?? "证据不足"}
- 最可能失败节点：${failedNode?.node_title ?? "未能从本次 trace 中确认"}
- 置信度：${confidence}

## 调用树

${tree || "未能从本次 trace 中确认"}

## 关键证据

| 节点 | 状态 | 证据 | 说明 |
|---|---|---|---|
${evidenceRows || "| 无 | unknown | 无 | 证据不足 |"}

## 根因分析

${rootCause ?? "证据不足。"}

## 修复建议

${recommendations.map((item) => `- ${item}`).join("\n")}

## 性能观察

${performanceBlock}

## 缺失信息

- ${missingInfo}
`;

  return {
    ok: true,
    report_markdown: report,
    root_cause: focus === "performance" ? null : rootCause,
    failed_node: failedNode?.node_title ?? null,
    confidence,
    recommendations
  };
}
