import { afterEach, describe, expect, it } from "vitest";
import { LOGIN_HINT_LABELS, LOGGED_IN_HINT_LABELS } from "../src/browser/selectors.js";
import { guessLoggedIn, openPage, resetBrowserSession } from "../src/browser/session.js";

const READINESS_HINTS = [...LOGIN_HINT_LABELS, ...LOGGED_IN_HINT_LABELS];

afterEach(async () => {
  await resetBrowserSession();
});

describe("live coze smoke", () => {
  it(
    "opens coze.cn with the persistent browser profile and requires an existing login session",
    async () => {
      const page = await openPage("https://www.coze.cn/", true);
      await page.waitForLoadState("domcontentloaded");
      await page.waitForFunction(
        ({ hints }) => hints.some((hint) => document.body?.innerText.includes(hint)),
        { hints: READINESS_HINTS },
        { timeout: 15000 }
      );

      expect(page.url()).toMatch(/^https:\/\/www\.coze\.cn/);

      const loggedIn = await guessLoggedIn(page);
      if (!loggedIn) {
        throw new Error("未检测到 Coze 登录态，请先在本机持久化浏览器 profile 中手动登录后再运行该测试。");
      }
    },
    30000
  );
});

