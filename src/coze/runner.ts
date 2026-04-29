import path from "node:path";
import type { Page } from "playwright";
import { openPage } from "../browser/session.js";
import { RUN_BUTTON_LABELS, WORKFLOW_PARAMETER_INPUT_SELECTORS } from "../browser/selectors.js";
import { ensureRunArtifactsDir } from "../trace/store.js";
import { createRunId, createTraceId } from "../utils/ids.js";
import { writePrettyJson } from "../utils/json.js";
import { extractNodeDetailPanels } from "./detail-panel.js";
import { captureDomSummary, captureScreenshot, captureVisibleText } from "./dom-capture.js";
import { extractNodePanels } from "./extractor.js";
import { startNetworkCapture } from "./network-capture.js";

export interface RunDebugInput {
  workflow_url: string;
  parameters?: Record<string, unknown>;
  headed?: boolean;
  capture_network?: boolean;
  capture_screenshots?: boolean;
  max_wait_ms?: number;
}

export interface RunDebugResult {
  ok: boolean;
  run_id: string;
  trace_id: string;
  status: "completed" | "failed" | "incomplete";
  summary: { node_count: number; failed_node_count: number; warning_count: number };
  artifacts_dir: string;
  message: string;
}

export async function runWorkflowDebug(input: RunDebugInput): Promise<RunDebugResult> {
  const runId = createRunId();
  const traceId = createTraceId();
  const artifactsDir = await ensureRunArtifactsDir(runId);
  const warnings: string[] = [];
  const page = await openPage(input.workflow_url, input.headed ?? true);

  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1500);

  const networkHandle = input.capture_network === false ? null : await startNetworkCapture(page, path.join(artifactsDir, "network.jsonl"));

  if (input.parameters) {
    const filled = await tryFillParameters(page, JSON.stringify(input.parameters, null, 2));
    if (!filled) warnings.push("未能自动填入调试参数，已继续尝试运行。");
  }

  if ((input.capture_screenshots ?? true) === true) {
    await captureScreenshot(page, path.join(artifactsDir, "screenshots"), "before-run");
  }

  const clicked = await clickRunButton(page);
  if (!clicked) {
    warnings.push("未找到可点击的运行按钮。");
  } else {
    await clickStartDebugButton(page);
  }

  await page.waitForTimeout(Math.min(input.max_wait_ms ?? 120000, 5000));
  await captureVisibleText(page, path.join(artifactsDir, "visible_text.txt"));
  await captureDomSummary(page, path.join(artifactsDir, "dom-summary.json"));

  const panelData = await extractNodePanels(page);
  warnings.push(...panelData.warnings);
  await writePrettyJson(path.join(artifactsDir, "node-panels.json"), panelData.nodes);

  const detailPanelData = await extractNodeDetailPanels(page);
  warnings.push(...detailPanelData.warnings);
  await writePrettyJson(path.join(artifactsDir, "node-detail-panels.json"), detailPanelData.nodes);

  await writePrettyJson(path.join(artifactsDir, "warnings.json"), warnings);

  if (networkHandle) {
    await networkHandle.stop();
  }

  const status: RunDebugResult["status"] = clicked ? "completed" : "incomplete";
  const summary = {
    node_count: panelData.nodes.length,
    failed_node_count: panelData.nodes.filter((node) => /failed|失败/i.test(node.status)).length,
    warning_count: warnings.length
  };

  await writePrettyJson(path.join(artifactsDir, "run-meta.json"), {
    run_id: runId,
    trace_id: traceId,
    workflow_url: input.workflow_url,
    status,
    warnings,
    summary,
    started_at: new Date().toISOString(),
    ended_at: new Date().toISOString()
  });

  return {
    ok: true,
    run_id: runId,
    trace_id: traceId,
    status,
    summary,
    artifacts_dir: artifactsDir,
    message: warnings.length > 0 ? warnings.join(" ") : "已完成一次本地调试抓取。"
  };
}

export async function tryFillParameters(page: Page, prettyJson: string): Promise<boolean> {
  for (const selector of WORKFLOW_PARAMETER_INPUT_SELECTORS) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) > 0) {
      await locator.fill(prettyJson).catch(async () =>
        locator.evaluate((el, value) => {
          (el as HTMLTextAreaElement).value = value;
        }, prettyJson)
      );
      return true;
    }
  }
  return false;
}

export async function clickRunButton(page: Page): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    for (const label of RUN_BUTTON_LABELS) {
      const buttons = page.getByRole("button", { name: new RegExp(label, "i") });
      const button = typeof buttons.last === "function" ? buttons.last() : buttons.first();
      if ((await button.count()) > 0) {
        await button.click();
        return true;
      }
    }

    for (const label of RUN_BUTTON_LABELS) {
      const button = page.locator("button").filter({ hasText: new RegExp(label, "i") }).last();
      if ((await button.count()) > 0) {
        await button.click();
        return true;
      }
    }

    if (typeof page.waitForTimeout === "function") {
      await page.waitForTimeout(500);
    }
  }

  return false;
}

export async function clickStartDebugButton(page: Page): Promise<boolean> {
  const button = page.getByRole("button", { name: /保存并开始对话调试|开始对话调试|开始调试|Start/i }).last();
  if ((await button.count()) === 0) {
    return false;
  }

  await button.click().catch(() => undefined);
  return true;
}
