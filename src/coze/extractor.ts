import type { Page } from "playwright";
import { DURATION_PANEL_LABELS, ERROR_PANEL_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, STATUS_LABELS } from "../browser/selectors.js";

export interface ExtractedNodePanel {
  node_id?: string | null;
  node_title: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error_message: string | null;
  cost_ms: number | null;
  evidence_ref: string;
}

export function extractNodePanelsFromText(text: string): { nodes: ExtractedNodePanel[]; warnings: string[] } {
  const lines = text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const status = STATUS_LABELS.find((label) => text.includes(label)) ?? "unknown";
  const firstNodeTitle = lines.find((line) => line.length < 80) ?? "Unknown Node";
  const findValue = (labels: string[]): string | null => {
    const match = lines.find((line) => labels.some((label) => line.includes(label)));
    return match ?? null;
  };

  return {
    warnings: [],
    nodes: [
      {
        node_id: null,
        node_title: firstNodeTitle,
        status,
        input_summary: findValue(INPUT_PANEL_LABELS),
        output_summary: findValue(OUTPUT_PANEL_LABELS),
        error_message: findValue(ERROR_PANEL_LABELS),
        cost_ms: findCostMs(lines),
        evidence_ref: "node-panels.json#0"
      }
    ]
  };
}

export async function extractNodePanels(page: Page): Promise<{ nodes: ExtractedNodePanel[]; warnings: string[] }> {
  const payload = await page.evaluate(
    ({ STATUS_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, ERROR_PANEL_LABELS, DURATION_PANEL_LABELS }) => {
      const textOf = (element: Element): string => ((element as HTMLElement).innerText ?? element.textContent ?? "").trim();
      const firstLine = (text: string): string => text.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "Unknown Node";
      const findValue = (lines: string[], labels: string[]): string | null => lines.find((line) => labels.some((label) => line.includes(label))) ?? null;
      const findCostMs = (lines: string[]): number | null => {
        const durationLine = lines.find((line) => DURATION_PANEL_LABELS.some((label) => line.includes(label)));
        const match = durationLine?.match(/(\d+)/);
        return match ? Number(match[1]) : null;
      };

      const canvasNodes = Array.from(document.querySelectorAll<HTMLElement>("[data-node-id]"))
        .map((element, order) => {
          const text = textOf(element);
          const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
          const rect = element.getBoundingClientRect();
          return {
            node_id: element.getAttribute("data-node-id"),
            node_title: firstLine(text),
            status: STATUS_LABELS.find((label) => text.includes(label)) ?? "unknown",
            input_summary: findValue(lines, INPUT_PANEL_LABELS),
            output_summary: findValue(lines, OUTPUT_PANEL_LABELS),
            error_message: findValue(lines, ERROR_PANEL_LABELS),
            cost_ms: findCostMs(lines),
            evidence_ref: `node-panels.json#${order}`,
            order,
            x: rect.x,
            y: rect.y
          };
        })
        .filter((node) => node.node_title !== "Unknown Node")
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .map(({ x, y, order, ...node }, index) => ({ ...node, evidence_ref: `node-panels.json#${index}` }));

      return { text: document.body.innerText, canvasNodes };
    },
    { STATUS_LABELS, INPUT_PANEL_LABELS, OUTPUT_PANEL_LABELS, ERROR_PANEL_LABELS, DURATION_PANEL_LABELS }
  );

  if (payload.canvasNodes.length > 0) {
    return { nodes: payload.canvasNodes, warnings: [] };
  }

  const result = extractNodePanelsFromText(payload.text);
  if (result.nodes.length === 0) {
    result.warnings.push("未能稳定识别节点详情面板，后续仅依赖 network 和 visible text。");
  }
  return result;
}

function findCostMs(lines: string[]): number | null {
  const durationLine = lines.find((line) => DURATION_PANEL_LABELS.some((label) => line.includes(label)));
  if (!durationLine) {
    return null;
  }
  const match = durationLine.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}
