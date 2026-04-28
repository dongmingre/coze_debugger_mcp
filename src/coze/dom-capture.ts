import fs from "fs-extra";
import path from "node:path";
import type { Page } from "playwright";
import { sanitizeText } from "../trace/sanitizer.js";
import { writePrettyJson } from "../utils/json.js";

export async function captureVisibleText(page: Page, outputPath: string): Promise<void> {
  const text = await page.locator("body").innerText().catch(() => "");
  await fs.outputFile(outputPath, sanitizeText(text) ?? "", "utf8");
}

export async function captureDomSummary(page: Page, outputPath: string): Promise<void> {
  const summary = await page.evaluate(() => {
    const textFrom = (selector: string): string[] =>
      Array.from(document.querySelectorAll<HTMLElement>(selector))
        .map((element) => (element.innerText ?? element.textContent ?? "").trim())
        .filter(Boolean)
        .slice(0, 30);

    return {
      title: document.title,
      url_hint: `${location.origin}${location.pathname}`,
      buttons: textFrom("button"),
      textareas: document.querySelectorAll("textarea").length,
      editable_count: document.querySelectorAll('[contenteditable="true"]').length,
      possible_node_labels: textFrom("[role='button'], .node, .workflow-node, .react-flow__node"),
      visible_error_texts: Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .map((element) => (element.innerText ?? element.textContent ?? "").trim())
        .filter((text) => text.includes("错误") || text.includes("Error") || text.includes("失败") || text.includes("Failed"))
        .slice(0, 20)
    };
  });

  await writePrettyJson(outputPath, summary);
}

export async function captureScreenshot(page: Page, screenshotsDir: string, label: string): Promise<string> {
  await fs.ensureDir(screenshotsDir);
  const fileName = `${label}.png`;
  const fullPath = path.join(screenshotsDir, fileName);
  await page.screenshot({ path: fullPath, fullPage: true });
  return fullPath;
}
