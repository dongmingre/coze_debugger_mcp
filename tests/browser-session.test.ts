import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const launchPersistentBrowserMock = vi.fn();

vi.mock("../src/browser/launch.js", () => ({
  launchPersistentBrowser: launchPersistentBrowserMock
}));

type FakePage = {
  goto: ReturnType<typeof vi.fn>;
  locator: ReturnType<typeof vi.fn>;
};

type FakeContext = {
  pages: () => FakePage[];
  newPage: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function createFakePage(bodyText = ""): FakePage {
  return {
    goto: vi.fn().mockResolvedValue(undefined),
    locator: vi.fn(() => ({
      innerText: vi.fn().mockResolvedValue(bodyText)
    }))
  };
}

function createFakeContext(existingPages: FakePage[], createdPage?: FakePage): FakeContext {
  const pages = [...existingPages];
  const nextPage = createdPage ?? createFakePage();

  return {
    pages: () => pages,
    newPage: vi.fn().mockImplementation(async () => {
      pages.push(nextPage);
      return nextPage;
    }),
    close: vi.fn().mockResolvedValue(undefined)
  };
}

beforeEach(() => {
  vi.resetModules();
  launchPersistentBrowserMock.mockReset();
});

afterEach(async () => {
  const sessionModule = await import("../src/browser/session.js");
  const resetBrowserSession = sessionModule["resetBrowserSession"] as undefined | (() => Promise<void>);
  await resetBrowserSession?.();
  vi.resetModules();
});

describe("browser selectors", () => {
  it("exposes shared heuristic label sets", async () => {
    const selectors = await import("../src/browser/selectors.js");

    expect(selectors.RUN_BUTTON_LABELS).toContain("运行");
    expect(selectors.LOGIN_HINT_LABELS).toContain("登录");
    expect(selectors.LOGGED_IN_HINT_LABELS).toContain("工作流");
    expect(selectors.INPUT_PANEL_LABELS).toContain("输入");
    expect(selectors.OUTPUT_PANEL_LABELS).toContain("输出");
    expect(selectors.ERROR_PANEL_LABELS).toContain("错误");
    expect(selectors.DURATION_PANEL_LABELS).toContain("耗时");
    expect(selectors.STATUS_LABELS).toContain("失败");
  });

  it("exports shared selector lists for workflow inputs and node panels", async () => {
    const selectors = (await import("../src/browser/selectors.js")) as Record<string, unknown>;

    expect(selectors["WORKFLOW_PARAMETER_INPUT_SELECTORS"]).toContain("textarea");
    expect(selectors["WORKFLOW_PARAMETER_INPUT_SELECTORS"]).toContain("[contenteditable='true']");
    expect(selectors["NODE_PANEL_TRIGGER_SELECTORS"]).toContain("[data-node-id]");
  });
});

describe("guessLoggedInFromText", () => {
  it("returns true when workspace hints exist without login prompts", async () => {
    const { guessLoggedInFromText } = await import("../src/browser/session.js");

    expect(guessLoggedInFromText("工作流 空间 头像")).toBe(true);
  });

  it("returns true for the personalized Coze homepage", async () => {
    const { guessLoggedInFromText } = await import("../src/browser/session.js");

    expect(guessLoggedInFromText("又见面啦，Dongmingre\n立即开始\n像朋友一样一直聊")).toBe(true);
  });

  it("returns false when login prompts dominate the page text", async () => {
    const { guessLoggedInFromText } = await import("../src/browser/session.js");

    expect(guessLoggedInFromText("请先登录后查看工作流")).toBe(false);
  });

});

describe("openPage", () => {
  it("reuses one persistent context across repeated page opens and can reset it", async () => {
    const sessionModule = (await import("../src/browser/session.js")) as Record<string, unknown>;
    const openPage = sessionModule["openPage"] as (url: string, headed?: boolean) => Promise<FakePage>;
    const resetBrowserSession = sessionModule["resetBrowserSession"] as undefined | (() => Promise<void>);

    const existingPage = createFakePage("工作流");
    const context = createFakeContext([existingPage]);
    launchPersistentBrowserMock.mockResolvedValue(context);

    const firstPage = await openPage("https://www.coze.cn/");
    const secondPage = await openPage("https://www.coze.cn/workflow/demo");

    expect(launchPersistentBrowserMock).toHaveBeenCalledTimes(1);
    expect(firstPage).toBe(existingPage);
    expect(secondPage).toBe(existingPage);
    expect(existingPage.goto).toHaveBeenNthCalledWith(1, "https://www.coze.cn/", {
      waitUntil: "domcontentloaded"
    });
    expect(existingPage.goto).toHaveBeenNthCalledWith(2, "https://www.coze.cn/workflow/demo", {
      waitUntil: "domcontentloaded"
    });

    expect(resetBrowserSession).toBeTypeOf("function");
    await resetBrowserSession?.();
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  it("creates and reuses a new shared page when the context starts empty", async () => {
    const { openPage } = await import("../src/browser/session.js");

    const createdPage = createFakePage("工作流");
    const context = createFakeContext([], createdPage);
    launchPersistentBrowserMock.mockResolvedValue(context);

    const firstPage = await openPage("https://www.coze.cn/workflow/demo");
    const secondPage = await openPage("https://www.coze.cn/workflow/demo");

    expect(context.newPage).toHaveBeenCalledTimes(1);
    expect(firstPage).toBe(createdPage);
    expect(secondPage).toBe(createdPage);
  });
});

describe("guessLoggedIn", () => {
  it("reads page text and delegates login-state guessing", async () => {
    const { guessLoggedIn } = await import("../src/browser/session.js");

    await expect(guessLoggedIn(createFakePage("工作流 空间"))).resolves.toBe(true);
    await expect(guessLoggedIn(createFakePage("请登录后继续"))).resolves.toBe(false);
  });
});
