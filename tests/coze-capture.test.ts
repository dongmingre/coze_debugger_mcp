import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { captureDomSummary, captureScreenshot, captureVisibleText } from "../src/coze/dom-capture.js";
import { extractNodeDetailPanels, parseNodeDetailText } from "../src/coze/detail-panel.js";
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


describe("parseNodeDetailText", () => {
  it("parses Chinese node detail blocks", () => {
    const result = parseNodeDetailText(
      "意图识别\n状态\n成功\n输入\nquery: 天气\n输出\nintent: weather\n耗时\n1234 ms",
      "Fallback",
      "node-1",
      0
    );

    expect(result).toMatchObject({
      node_id: "node-1",
      node_title: "意图识别",
      status: "成功",
      input_summary: "query: 天气",
      output_summary: "intent: weather",
      error_message: null,
      cost_ms: 1234,
      evidence_ref: "node-detail-panels.json#0",
      order: 0
    });
  });

  it("parses Chinese second duration units inline and on the next line", () => {
    const nextLineResult = parseNodeDetailText("意图识别\n状态\n成功\n耗时\n2秒", "Fallback", "node-1", 0);
    const inlineResult = parseNodeDetailText("意图识别\n状态\n成功\n耗时: 2秒", "Fallback", "node-1", 0);

    expect(nextLineResult.cost_ms).toBe(2000);
    expect(inlineResult.cost_ms).toBe(2000);
  });

  it("parses Chinese millisecond duration units inline and on the next line", () => {
    const nextLineResult = parseNodeDetailText("意图识别\n状态\n成功\n耗时\n200毫秒", "Fallback", "node-1", 0);
    const inlineResult = parseNodeDetailText("意图识别\n状态\n成功\n耗时: 200毫秒", "Fallback", "node-1", 0);

    expect(nextLineResult.cost_ms).toBe(200);
    expect(inlineResult.cost_ms).toBe(200);
  });

  it("parses English failure node detail blocks", () => {
    const result = parseNodeDetailText("Plugin A\nStatus\nFailed\nInput\nquery\nError\ntimeout\nDuration\n1.5s", "Fallback", null, 1);

    expect(result).toMatchObject({
      node_id: null,
      node_title: "Plugin A",
      status: "Failed",
      input_summary: "query",
      error_message: "timeout",
      cost_ms: 1500,
      evidence_ref: "node-detail-panels.json#1",
      order: 1
    });
  });

  it("redacts credential-like key-value text in panel text and summaries", () => {
    const result = parseNodeDetailText(
      [
        "Plugin A",
        "Status",
        "Failed",
        "Input",
        "Authorization: Basic input-secret",
        "Cookie: sid=cookie-secret",
        "access_token: input-token",
        "Output",
        "refresh_token=refresh-secret",
        "x-csrf-token: csrf-secret",
        "Error",
        "access_token=error-token",
        "Cookie: sid=error-cookie",
        "Duration",
        "12 ms"
      ].join("\n"),
      "Fallback",
      "node-1",
      0
    );

    expect(result.panel_text).toContain("Authorization: [REDACTED]");
    expect(result.panel_text).toContain("Cookie: [REDACTED]");
    expect(result.panel_text).toContain("access_token: [REDACTED]");
    expect(result.panel_text).toContain("refresh_token=[REDACTED]");
    expect(result.panel_text).toContain("x-csrf-token: [REDACTED]");
    expect(result.input_summary).toContain("Authorization: [REDACTED]");
    expect(result.input_summary).toContain("Cookie: [REDACTED]");
    expect(result.input_summary).toContain("access_token: [REDACTED]");
    expect(result.output_summary).toContain("refresh_token=[REDACTED]");
    expect(result.output_summary).toContain("x-csrf-token: [REDACTED]");
    expect(result.error_message).toContain("access_token=[REDACTED]");
    expect(result.error_message).toContain("Cookie: [REDACTED]");

    const returnedTexts = [result.panel_text, result.input_summary ?? "", result.output_summary ?? "", result.error_message ?? ""];
    for (const secret of ["input-secret", "cookie-secret", "input-token", "refresh-secret", "csrf-secret", "error-token", "error-cookie"]) {
      for (const text of returnedTexts) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("redacts quoted JSON-like secrets in panel text and summaries", () => {
    const result = parseNodeDetailText(
      [
        "Plugin A",
        "Status",
        "Failed",
        "Input",
        '{"access_token":"input-token","Cookie":"sid=input-cookie"}',
        "Output",
        "{'refresh_token':'refresh-secret','x-csrf-token':'csrf-secret'}",
        "Error",
        '{"access_token":"error-token","Cookie":"sid=error-cookie"}',
        "Duration",
        "12 ms"
      ].join("\n"),
      "Fallback",
      "node-1",
      0
    );

    expect(result.panel_text).toContain('"access_token":"[REDACTED]"');
    expect(result.panel_text).toContain('"Cookie":"[REDACTED]"');
    expect(result.panel_text).toContain("'refresh_token':'[REDACTED]'");
    expect(result.panel_text).toContain("'x-csrf-token':'[REDACTED]'");
    expect(result.input_summary).toContain('"access_token":"[REDACTED]"');
    expect(result.input_summary).toContain('"Cookie":"[REDACTED]"');
    expect(result.output_summary).toContain("'refresh_token':'[REDACTED]'");
    expect(result.output_summary).toContain("'x-csrf-token':'[REDACTED]'");
    expect(result.error_message).toContain('"access_token":"[REDACTED]"');
    expect(result.error_message).toContain('"Cookie":"[REDACTED]"');

    const returnedTexts = [result.panel_text, result.input_summary ?? "", result.output_summary ?? "", result.error_message ?? ""];
    for (const secret of ["input-token", "input-cookie", "refresh-secret", "csrf-secret", "error-token", "error-cookie"]) {
      for (const text of returnedTexts) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("uses fallback title when panel text starts with labels or status values", () => {
    const labelResult = parseNodeDetailText("状态\n成功\n输出\nok", "Canvas Node", "node-1", 0);
    const valueResult = parseNodeDetailText("成功\n输出\nok", "Canvas Node", "node-1", 0);

    expect(labelResult.node_title).toBe("Canvas Node");
    expect(labelResult.status).toBe("成功");
    expect(valueResult.node_title).toBe("Canvas Node");
    expect(valueResult.status).toBe("成功");
  });
});

describe("extractNodeDetailPanels", () => {
  it("clicks data-node-id canvas nodes and parses active detail panels in visual order", async () => {
    const clickedIds: string[] = [];
    let activeId: string | null = null;
    const canvasNodes = [
      { id: "node-2", title: "第二节点", x: 200, y: 10 },
      { id: "node-1", title: "第一节点", x: 10, y: 10 }
    ];
    const detailTextById: Record<string, string> = {
      "node-1": "第一节点\n状态\n成功\n输出\none\n耗时\n10 ms",
      "node-2": "第二节点\nStatus\nSuccess\nOutput\ntwo\nDuration\n1.5s"
    };
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return canvasNodes.map((node) => ({
            innerText: node.title,
            textContent: node.title,
            getAttribute: (name: string) => (name === "data-node-id" ? node.id : null),
            getBoundingClientRect: () => ({ x: node.x, y: node.y, width: 100, height: 50 })
          }));
        }
        if (selector.includes("detail") || selector.includes("drawer") || selector.includes("dialog")) {
          return activeId
            ? [
                {
                  innerText: detailTextById[activeId],
                  textContent: detailTextById[activeId]
                }
              ]
            : [];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({
        nth: (index: number) => ({
          click: async () => {
            const node = canvasNodes[index];
            if (!node) throw new Error(`missing node ${index}`);
            activeId = node.id;
            clickedIds.push(node.id);
          }
        })
      })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(clickedIds).toEqual(["node-1", "node-2"]);
      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(2);
      expect(result.nodes[0]).toMatchObject({
        node_id: "node-1",
        node_title: "第一节点",
        status: "成功",
        output_summary: "one",
        cost_ms: 10,
        evidence_ref: "node-detail-panels.json#0"
      });
      expect(result.nodes[1]).toMatchObject({
        node_id: "node-2",
        node_title: "第二节点",
        status: "Success",
        output_summary: "two",
        cost_ms: 1500,
        evidence_ref: "node-detail-panels.json#1"
      });
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("prefers current-node detail text over stale previous-node panels", async () => {
    const canvasNodes = [
      { id: "node-1", title: "First Node", x: 10, y: 10 },
      { id: "node-2", title: "Second Node", x: 200, y: 10 }
    ];
    let activeId: string | null = null;
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return canvasNodes.map((node) => ({
            innerText: node.title,
            textContent: node.title,
            getAttribute: (name: string) => (name === "data-node-id" ? node.id : null),
            getBoundingClientRect: () => ({ x: node.x, y: node.y, width: 100, height: 50 })
          }));
        }
        if (selector.includes("detail")) {
          if (activeId === "node-1") {
            return [
              {
                innerText: "First Node\nStatus\nSuccess\nOutput\none\nDuration\n10 ms",
                textContent: "First Node\nStatus\nSuccess\nOutput\none\nDuration\n10 ms"
              }
            ];
          }
          if (activeId === "node-2") {
            return [
              {
                innerText: "First Node\nStatus\nSuccess\nOutput\none\nDuration\n10 ms",
                textContent: "First Node\nStatus\nSuccess\nOutput\none\nDuration\n10 ms"
              },
              {
                innerText: "Second Node\nStatus\nFailed\nOutput\ntwo\nDuration\n20 ms",
                textContent: "Second Node\nStatus\nFailed\nOutput\ntwo\nDuration\n20 ms"
              }
            ];
          }
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({
        nth: (index: number) => ({
          click: async () => {
            activeId = canvasNodes[index]?.id ?? null;
          }
        })
      })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(2);
      expect(result.nodes[0]).toMatchObject({ node_id: "node-1", node_title: "First Node", output_summary: "one" });
      expect(result.nodes[1]).toMatchObject({ node_id: "node-2", node_title: "Second Node", status: "Failed", output_summary: "two" });
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("skips unchanged first-node stale panels that do not identify the clicked node", async () => {
    const staleText = "Other Node\nStatus\nSuccess\nOutput\nstale\nDuration\n10 ms";
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Current Node",
              textContent: "Current Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-current" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [{ innerText: staleText, textContent: staleText }];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("global or stale detail panel");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("skips unchanged global status panels without node identity", async () => {
    const globalPanelText = "Global Run Status\nStatus\nSuccess\nDuration\n5 ms";
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [
            {
              innerText: globalPanelText,
              textContent: globalPanelText
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("global or stale detail panel");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("skips post-click-only global status panels without node identity", async () => {
    const globalPanelText = "Global Run Status\nStatus\nSuccess\nDuration\n5 ms";
    let clicked = false;
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return clicked ? [{ innerText: globalPanelText, textContent: globalPanelText }] : [];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => { clicked = true; } }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("global or stale detail panel");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("skips unrelated body or panel text and emits a sanitized warning", async () => {
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "Marketing page Cookie: sid=body-secret access_token=body-token" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [
            {
              innerText: "Unrelated drawer text Authorization: Basic panel-secret",
              textContent: "Unrelated drawer text Authorization: Basic panel-secret"
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("[REDACTED]");
      expect(result.warnings[0]).not.toContain("panel-secret");
      expect(result.warnings[0]).not.toContain("body-secret");
      expect(result.warnings[0]).not.toContain("body-token");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("does not use document body canvas text as detail-panel evidence", async () => {
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "Canvas Node\n输入\nquery\n输出\nanswer\nCookie: sid=body-secret" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node\n输入\nquery\n输出\nanswer",
              textContent: "Canvas Node\n输入\nquery\n输出\nanswer",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("no execution-detail signals");
      expect(result.warnings[0]).not.toContain("body-secret");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("skips candidate panels with only input and output labels", async () => {
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [
            {
              innerText: "Canvas Node\n输入\nquery\n输出\nanswer",
              textContent: "Canvas Node\n输入\nquery\n输出\nanswer"
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.nodes).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("no execution-detail signals");
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("accepts candidate panels with an error label even without status or duration", async () => {
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [
            {
              innerText: "Canvas Node\n错误",
              textContent: "Canvas Node\n错误"
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]).toMatchObject({
        node_id: "node-1",
        node_title: "Canvas Node",
        status: "unknown"
      });
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("accepts candidate panels with a duration label even without status or error", async () => {
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return [
            {
              innerText: "Canvas Node\n耗时",
              textContent: "Canvas Node\n耗时"
            }
          ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => undefined }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]).toMatchObject({
        node_id: "node-1",
        node_title: "Canvas Node",
        status: "unknown"
      });
    } finally {
      globalWithDocument.document = previousDocument;
    }
  });

  it("chooses a later candidate panel when earlier panel text has no detail signals", async () => {
    let clicked = false;
    const globalWithDocument = globalThis as unknown as { document?: unknown };
    const previousDocument = globalWithDocument.document;
    globalWithDocument.document = {
      body: { innerText: "body fallback" },
      querySelectorAll: (selector: string) => {
        if (selector === "[data-node-id]") {
          return [
            {
              innerText: "Canvas Node",
              textContent: "Canvas Node",
              getAttribute: (name: string) => (name === "data-node-id" ? "node-1" : null),
              getBoundingClientRect: () => ({ x: 10, y: 10, width: 100, height: 50 })
            }
          ];
        }
        if (selector.includes("detail")) {
          return clicked
            ? [
                {
                  innerText: "Unrelated helper panel",
                  textContent: "Unrelated helper panel"
                },
                {
                  innerText: "状态\n成功\n输出\ndone\n耗时\n5 ms",
                  textContent: "状态\n成功\n输出\ndone\n耗时\n5 ms"
                }
              ]
            : [
                {
                  innerText: "Unrelated helper panel",
                  textContent: "Unrelated helper panel"
                }
              ];
        }
        return [];
      }
    };

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
      waitForTimeout: async () => undefined,
      locator: () => ({ nth: () => ({ click: async () => { clicked = true; } }) })
    };

    try {
      const result = await extractNodeDetailPanels(page as never);

      expect(result.warnings).toEqual([]);
      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]).toMatchObject({
        node_id: "node-1",
        node_title: "Canvas Node",
        status: "成功",
        output_summary: "done",
        cost_ms: 5
      });
    } finally {
      globalWithDocument.document = previousDocument;
    }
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
      expect(result.nodes.map((node) => node.node_id)).toEqual(["100001", "189880", "190287", "900001"]);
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
