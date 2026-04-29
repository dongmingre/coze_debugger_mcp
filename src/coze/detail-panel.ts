import type { Page } from "playwright";
import { sanitizeText } from "../trace/sanitizer.js";

const DETAIL_PANEL_TEXT_MAX_LENGTH = 6000;
const CLICK_TIMEOUT_MS = 800;
const AFTER_CLICK_WAIT_MS = 120;

const LABELS = {
  status: ["状态", "Status"],
  input: ["输入", "Input"],
  output: ["输出", "Output"],
  error: ["错误", "Error"],
  duration: ["耗时", "Duration", "Cost"]
};
const ALL_LABELS = Object.values(LABELS).flat();

export interface ExtractedNodeDetail {
  node_id: string | null;
  node_title: string;
  status: string;
  input_summary: string | null;
  output_summary: string | null;
  error_message: string | null;
  cost_ms: number | null;
  panel_text: string;
  evidence_ref: string;
  order: number;
}

interface CanvasNodeCandidate {
  selector: string;
  selectorIndex: number;
  nodeId: string | null;
  title: string;
  x: number;
  y: number;
}

export function parseNodeDetailText(text: string, fallbackTitle: string, nodeId: string | null, order: number): ExtractedNodeDetail {
  const panelText = sanitizeText(text, DETAIL_PANEL_TEXT_MAX_LENGTH) ?? "";
  const lines = splitLines(panelText);
  const sanitizedFallbackTitle = sanitizeText(fallbackTitle, 300)?.trim();
  const nodeTitle = panelTitle(lines, sanitizedFallbackTitle) ?? sanitizedFallbackTitle ?? `Node ${order + 1}`;
  const status = extractBlock(lines, LABELS.status) ?? inferInlineStatus(panelText) ?? "unknown";
  const durationText = extractBlock(lines, LABELS.duration);

  return {
    node_id: nodeId,
    node_title: nodeTitle,
    status,
    input_summary: extractBlock(lines, LABELS.input),
    output_summary: extractBlock(lines, LABELS.output),
    error_message: extractBlock(lines, LABELS.error),
    cost_ms: parseDurationMs(durationText ?? panelText),
    panel_text: panelText,
    evidence_ref: `node-detail-panels.json#${order}`,
    order
  };
}

export async function extractNodeDetailPanels(page: Page): Promise<{ nodes: ExtractedNodeDetail[]; warnings: string[] }> {
  const warnings: string[] = [];
  const nodes: ExtractedNodeDetail[] = [];
  const candidates = await discoverCanvasNodes(page).catch((error: unknown) => {
    warnings.push(`Failed to discover canvas nodes: ${errorMessage(error)}`);
    return [] as CanvasNodeCandidate[];
  });

  if (candidates.length === 0) {
    warnings.push("No canvas nodes found for detail panel extraction.");
    return { nodes, warnings };
  }

  for (let order = 0; order < candidates.length; order += 1) {
    const candidate = candidates[order];
    if (!candidate) continue;

    const candidateLabelText = candidateLabel(candidate);
    const beforeClickTexts = await captureDetailPanelCandidates(page).catch((error: unknown) => {
      warnings.push(`Failed to capture pre-click detail panel state for node ${candidateLabelText}: ${errorMessage(error)}`);
      return [] as string[];
    });

    try {
      await page.locator(candidate.selector).nth(candidate.selectorIndex).click({ timeout: CLICK_TIMEOUT_MS });
    } catch (error) {
      warnings.push(`Failed to click node ${candidateLabelText}: ${errorMessage(error)}`);
      continue;
    }

    try {
      await page.waitForTimeout(AFTER_CLICK_WAIT_MS);
    } catch (error) {
      warnings.push(`Failed to wait after clicking node ${candidateLabelText}: ${errorMessage(error)}`);
    }

    try {
      const candidateTexts = await captureDetailPanelCandidates(page);
      const panelText = selectDetailPanelText(candidateTexts, beforeClickTexts, candidate, order);
      if (!panelText) {
        warnings.push(`Skipped detail panel for node ${candidateLabelText}: global or stale detail panel or no execution-detail signals in captured text${warningSnippet(candidateTexts[0])}.`);
        continue;
      }
      nodes.push(parseNodeDetailText(panelText, candidate.title, candidate.nodeId, order));
    } catch (error) {
      warnings.push(`Failed to capture detail panel for node ${candidateLabelText}: ${errorMessage(error)}`);
    }
  }

  return { nodes, warnings };
}

async function discoverCanvasNodes(page: Page): Promise<CanvasNodeCandidate[]> {
  const candidates = await page.evaluate(() => {
    const selectors = ["[data-node-id]", ".react-flow__node", ".workflow-node", ".node"];
    const textOf = (element: Element): string => ((element as HTMLElement).innerText ?? element.textContent ?? "").trim();
    const firstLine = (text: string): string => text.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "Unknown Node";

    for (const selector of selectors) {
      const matches = Array.from(document.querySelectorAll<HTMLElement>(selector));
      if (matches.length === 0) continue;

      return matches.map((element, selectorIndex) => {
        const rect = element.getBoundingClientRect();
        const text = textOf(element);
        return {
          selector,
          selectorIndex,
          nodeId: element.getAttribute("data-node-id") ?? element.getAttribute("data-id") ?? element.id ?? null,
          title: firstLine(text),
          x: rect.x,
          y: rect.y
        };
      });
    }

    return [];
  });

  return candidates.sort((a, b) => a.x - b.x || a.y - b.y);
}

async function captureDetailPanelCandidates(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selectors = [
      "[data-testid*='detail' i]",
      "[data-testid*='panel' i]",
      "[data-testid*='drawer' i]",
      "[data-testid*='dialog' i]",
      "[data-testid*='config' i]",
      "[class*='detail' i]",
      "[class*='panel' i]",
      "[class*='drawer' i]",
      "[class*='dialog' i]",
      "[class*='config' i]",
      "[role='dialog']",
      "aside"
    ];
    const textOf = (element: Element | null): string => {
      if (!element) return "";
      return ((element as HTMLElement).innerText ?? element.textContent ?? "").trim();
    };

    const panelTexts = selectors.flatMap((selector) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((element) => textOf(element))
        .filter(Boolean)
    );

    return panelTexts;
  });
}

function selectDetailPanelText(candidateTexts: string[], beforeClickTexts: string[], candidate: CanvasNodeCandidate, order: number): string | null {
  const withSignals = uniquePanelTexts(candidateTexts.filter(hasNodeDetailSignals));
  const withIdentity = withSignals.find((text) => containsCandidateIdentity(text, candidate));
  if (withIdentity) return withIdentity;

  const beforeSet = new Set(beforeClickTexts.map(normalizePanelText));
  const changed = withSignals.find((text) => !beforeSet.has(normalizePanelText(text)) && !isLikelyGlobalStatusPanel(text));
  if (changed) return changed;

  const singlePostClickPanel = withSignals.length === 1 && candidateTexts.length === 1 && beforeClickTexts.length === 0 && !isLikelyGlobalStatusPanel(withSignals[0]) ? withSignals[0] : undefined;
  return singlePostClickPanel ?? null;
}

function uniquePanelTexts(texts: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const text of texts) {
    const normalized = normalizePanelText(text);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(text);
  }
  return unique;
}

function containsCandidateIdentity(text: string, candidate: CanvasNodeCandidate): boolean {
  const normalizedText = normalizePanelText(text);
  const identities = [candidate.nodeId, candidate.title]
    .map((value) => sanitizeText(value, 300)?.trim())
    .filter((value): value is string => Boolean(value));

  return identities.some((identity) => normalizedText.includes(normalizePanelText(identity)));
}

function normalizePanelText(text: string): string {
  return (sanitizeText(text, DETAIL_PANEL_TEXT_MAX_LENGTH) ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isLikelyGlobalStatusPanel(text: string): boolean {
  const normalized = normalizePanelText(text);
  return /\bglobal\b|全局|运行状态|run status/.test(normalized);
}

function hasNodeDetailSignals(text: string): boolean {
  const sanitized = sanitizeText(text, DETAIL_PANEL_TEXT_MAX_LENGTH) ?? "";
  const lines = splitLines(sanitized);
  const status = extractBlock(lines, LABELS.status) ?? inferInlineStatus(sanitized);
  const hasKnownStatus = status != null && isStatusValue(status);
  const hasError = hasLabel(lines, LABELS.error);
  const hasDuration = hasLabel(lines, LABELS.duration) || parseDurationMs(sanitized) != null;
  return hasKnownStatus || hasError || hasDuration;
}

function hasLabel(lines: string[], labels: string[]): boolean {
  return lines.some((line) => labels.some((label) => isExactLabel(line, label) || extractInlineLabelValue(line, label) != null));
}

function extractBlock(lines: string[], labels: string[]): string | null {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;

    for (const label of labels) {
      const inlineValue = extractInlineLabelValue(line, label);
      if (inlineValue != null) {
        return inlineValue;
      }

      if (isExactLabel(line, label)) {
        const blockLines: string[] = [];
        for (let nextIndex = index + 1; nextIndex < lines.length; nextIndex += 1) {
          const nextLine = lines[nextIndex];
          if (nextLine && isKnownLabelLine(nextLine)) break;
          if (nextLine) blockLines.push(nextLine);
        }
        const block = blockLines.join("\n").trim();
        return block.length > 0 ? block : null;
      }
    }
  }

  return null;
}

function extractInlineLabelValue(line: string, label: string): string | null {
  const escaped = escapeRegExp(label);
  const match = line.match(new RegExp(`^${escaped}\\s*[:：]\\s*(.+)$`, "i"));
  return match?.[1]?.trim() ?? null;
}

function isKnownLabelLine(line: string): boolean {
  return ALL_LABELS.some((label) => isExactLabel(line, label) || extractInlineLabelValue(line, label) != null);
}

function isExactLabel(line: string, label: string): boolean {
  return line.trim().toLowerCase() === label.toLowerCase();
}

function panelTitle(lines: string[], fallbackTitle: string | undefined): string | null {
  const firstLine = lines[0];
  if (!firstLine) return null;
  if (isKnownLabelLine(firstLine) || isStatusValue(firstLine) || looksLikeDetailValue(firstLine)) return null;
  if (fallbackTitle && firstLine.toLowerCase() === fallbackTitle.toLowerCase()) return fallbackTitle;
  return firstLine;
}

function inferInlineStatus(text: string): string | null {
  const match = text.match(/\b(Success|Failed|Skipped|Running)\b|成功|失败|跳过|运行中/i);
  return match?.[0] ?? null;
}

function isStatusValue(line: string): boolean {
  return /^(Success|Failed|Skipped|Running|成功|失败|跳过|运行中)$/i.test(line.trim());
}

function looksLikeDetailValue(line: string): boolean {
  return line.includes(":") || line.includes("：") || line.includes("=") || parseDurationMs(line) != null;
}

function candidateLabel(candidate: CanvasNodeCandidate): string {
  return sanitizeText(candidate.nodeId ?? candidate.title, 300) ?? "unknown";
}

function warningSnippet(text: string | undefined): string {
  const sanitized = sanitizeText(text, 300)?.trim();
  return sanitized ? `: ${sanitized}` : "";
}

function parseDurationMs(text: string | null): number | null {
  if (!text) return null;
  const secondsMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|second|seconds|秒)(?![\p{L}\p{N}_])/iu);
  if (secondsMatch?.[1]) return Math.round(Number(secondsMatch[1]) * 1000);

  const msMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:ms|毫秒)(?![\p{L}\p{N}_])/iu);
  if (msMatch?.[1]) return Math.round(Number(msMatch[1]));

  return null;
}

function splitLines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? sanitizeText(error.message, 500) ?? "unknown error" : sanitizeText(String(error), 500) ?? "unknown error";
}
