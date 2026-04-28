import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { captureDomSummary, captureScreenshot, captureVisibleText } from "../src/coze/dom-capture.js";
import { extractNodePanels, extractNodePanelsFromText } from "../src/coze/extractor.js";
import { startNetworkCapture } from "../src/coze/network-capture.js";
import { clickRunButton, tryFillParameters } from "../src/coze/runner.js";

class FakeEventPage {
  private listeners = new Map<string, Array<(payload: unknown) => unknown | Promise<unknown>>>();

  on(event: string, listener: (payload: unknown) => unknown | Promise<unknown>): void {
    const current = this.listeners.get(event) ?? [];
    current.push(listener);
    this.listeners.set(event, current);
  }

  off(event: string, listener: (payload: unknown) => unknown | Promise<unknown>): void {
    const current = this.listeners.get(event) ?? [];
    this.listeners.set(
      event,
      current.filter((entry) => entry !== listener)
    );
  }

  async emit(event: string, payload: unknown): Promise<void> {
    for (const listener of this.listeners.get(event) ?? []) {
      await listener(payload);
    }
  }
}

class FakeLocator {
  constructor(
    private readonly present: boolean,
    private readonly state: { filled?: string; clicked?: number },
    private readonly fillFails = false
  ) {}

  first(): FakeLocator {
    return this;
  }

  async count(): Promise<number> {
    return this.present ? 1 : 0;
  }

  async fill(value: string): Promise<void> {
    if (this.fillFails) {
      throw new Error("fill failed");
    }
    this.state.filled = value;
  }

  async evaluate(callback: (element: unknown, value: string) => void, value: string): Promise<void> {
    callback({ value: "" }, value);
    this.state.filled = value;
  }

  async click(): Promise<void> {
    this.state.clicked = (this.state.clicked ?? 0) + 1;
  }
}

afterEach(async () => {
  const entries = await fs.readdir(os.tmpdir());
  await Promise.all(
    entries
      .filter((entry) => entry.startsWith("coze-capture-test-"))
      .map((entry) => fs.remove(path.join(os.tmpdir(), entry)))
  );
});

describe("startNetworkCapture", () => {
  it("writes sanitized network response rows to disk", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-capture-test-"));
    const outputPath = path.join(outputDir, "network.jsonl");
    const page = new FakeEventPage();
    const handle = await startNetworkCapture(page as never, outputPath);

    await page.emit("response", {
      request: () => ({
        timing: () => ({ startTime: 123 }),
        url: () => "https://www.coze.cn/api/debug?token=secret",
        method: () => "POST",
        resourceType: () => "fetch",
        headers: () => ({ authorization: "Bearer secret-token", accept: "application/json" })
      }),
      status: () => 200,
      text: async () => JSON.stringify({ access_token: "token-1", keep: "ok" })
    });

    await handle.stop();

    const row = JSON.parse(await fs.readFile(outputPath, "utf8").then((text) => text.trim()));
    expect(row.url_hint).toBe("https://www.coze.cn/api/debug");
    expect(row.request_headers_sanitized.authorization).toBe("[REDACTED]");
    expect(row.response_body_excerpt_sanitized.access_token).toBe("[REDACTED]");
    expect(row.response_body_excerpt_sanitized.keep).toBe("ok");
  });
});

describe("dom capture helpers", () => {
  it("captures sanitized visible text, dom summary, and screenshot file", async () => {
    const outputDir = await fs.mkdtemp(path.join(os.tmpdir(), "coze-capture-test-"));
    const visiblePath = path.join(outputDir, "visible.txt");
    const summaryPath = path.join(outputDir, "summary.json");
    const screenshotsDir = path.join(outputDir, "shots");

    const page = {
      locator: () => ({ innerText: async () => "Bearer abc.def email test@example.com" }),
      evaluate: async () => ({
        title: "Demo Workflow",
        url_hint: "https://www.coze.cn/workflow/demo",
        buttons: ["运行"],
        textareas: 1,
        editable_count: 0,
        possible_node_labels: ["Plugin A"],
        visible_error_texts: ["missing field"]
      }),
      screenshot: async ({ path: filePath }: { path: string }) => {
        await fs.outputFile(filePath, "png", "utf8");
      }
    };

    await captureVisibleText(page as never, visiblePath);
    await captureDomSummary(page as never, summaryPath);
    const screenshotPath = await captureScreenshot(page as never, screenshotsDir, "before-run");

    expect(await fs.readFile(visiblePath, "utf8")).toContain("[REDACTED]");
    await expect(fs.readJson(summaryPath)).resolves.toMatchObject({ title: "Demo Workflow", buttons: ["运行"] });
    expect(screenshotPath).toBe(path.join(screenshotsDir, "before-run.png"));
    expect(await fs.pathExists(screenshotPath)).toBe(true);
  });
});

describe("extractNodePanelsFromText", () => {
  it("builds a single heuristic node panel from visible text", () => {
    const result = extractNodePanelsFromText("Plugin A\n输入: query=空\n输出: 无\n错误: missing field\n失败");

    expect(result.warnings).toEqual([]);
    expect(result.nodes[0]).toMatchObject({
      node_title: "Plugin A",
      status: "失败",
      input_summary: "输入: query=空",
      output_summary: "输出: 无",
      error_message: "错误: missing field",
      evidence_ref: "node-panels.json#0"
    });
  });
});

describe("extractNodePanels", () => {
  it("extracts every workflow canvas node marked with data-node-id", async () => {
    const canvasNodes = [
      { id: "100001", text: "开始\n输入\nUSER_INPUT\nCONVERSATION_NAME", x: 10, y: 10 },
      { id: "189880", text: "大模型\n输入\ninput\n输出\noutput", x: 200, y: 10 },
      { id: "190287", text: "大模型_1\n输入\ninput\n输出\noutput", x: 400, y: 10 },
      { id: "900001", text: "结束\n输出\noutput\n输出类型\n返回文本", x: 600, y: 10 }
    ];
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: canvasNodes.map((node) => node.text).join("\n") },
      querySelectorAll: (selector: string) =>
        selector === "[data-node-id]"
          ? canvasNodes.map((node) => ({
              id: node.id,
              innerText: node.text,
              textContent: node.text,
              getAttribute: (name: string) => (name === "data-node-id" ? node.id : null),
              getBoundingClientRect: () => ({ x: node.x, y: node.y, width: 360, height: 100 })
            }))
          : []
    };

    const page = {
      evaluate: async (callback: (input: unknown) => unknown, input: unknown) => callback(input)
    };

    try {
      const result = await extractNodePanels(page as never);

      expect(result.nodes.map((node) => node.node_title)).toEqual(["开始", "大模型", "大模型_1", "结束"]);
      expect(result.nodes).toHaveLength(4);
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });
});

describe("runner helpers", () => {
  it("fills the first available parameter editor and clicks a matching run button", async () => {
    const fillState: { filled?: string } = {};
    const clickState: { clicked?: number } = {};
    const textareaLocator = new FakeLocator(true, fillState);
    const missingLocator = new FakeLocator(false, {});
    const buttonLocator = new FakeLocator(true, clickState);

    const page = {
      locator: (selector: string) => ({
        first: () => (selector === "textarea" ? textareaLocator : missingLocator)
      }),
      getByRole: (_role: string, options: { name: RegExp }) => ({
        first: () => (options.name.test("运行") ? buttonLocator : missingLocator)
      })
    };

    await expect(tryFillParameters(page as never, '{"x":1}')).resolves.toBe(true);
    expect(fillState.filled).toBe('{"x":1}');
    await expect(clickRunButton(page as never)).resolves.toBe(true);
    expect(clickState.clicked).toBe(1);
  });

  it("clicks the last matching run button when multiple candidates exist", async () => {
    const clickState: { clicked?: string } = {};
    const hiddenRun = new FakeLocator(true, { get clicked() { return 0; }, set clicked(_value) { clickState.clicked = "hidden"; } });
    const visibleRun = new FakeLocator(true, { get clicked() { return 0; }, set clicked(_value) { clickState.clicked = "visible"; } });
    const missingLocator = new FakeLocator(false, {});

    const page = {
      getByRole: (_role: string, options: { name: RegExp }) => ({
        first: () => (options.name.test("试运行") ? hiddenRun : missingLocator),
        last: () => (options.name.test("试运行") ? visibleRun : missingLocator)
      })
    };

    await expect(clickRunButton(page as never)).resolves.toBe(true);

    expect(clickState.clicked).toBe("visible");
  });

  it("falls back to button text when accessible role lookup does not find the run button", async () => {
    const clickState: { clicked?: number } = {};
    const missingLocator = new FakeLocator(false, {});
    const buttonLocator = new FakeLocator(true, clickState);

    const page = {
      getByRole: () => ({ first: () => missingLocator, last: () => missingLocator }),
      locator: (selector: string) => ({
        filter: ({ hasText }: { hasText: RegExp }) => ({
          last: () => (selector === "button" && hasText.test("试运行") ? buttonLocator : missingLocator)
        })
      })
    };

    await expect(clickRunButton(page as never)).resolves.toBe(true);

    expect(clickState.clicked).toBe(1);
  });

  it("waits briefly for the run button to appear before clicking", async () => {
    const clickState: { clicked?: number } = {};
    const missingLocator = new FakeLocator(false, {});
    const buttonLocator = new FakeLocator(true, clickState);
    let attempts = 0;

    const page = {
      waitForTimeout: async () => undefined,
      getByRole: (_role: string, options: { name: RegExp }) => ({
        first: () => missingLocator,
        last: () => {
          attempts += 1;
          return attempts >= 3 && options.name.test("试运行") ? buttonLocator : missingLocator;
        }
      }),
      locator: () => ({ filter: () => ({ last: () => missingLocator }) })
    };

    await expect(clickRunButton(page as never)).resolves.toBe(true);

    expect(clickState.clicked).toBe(1);
  });
});
