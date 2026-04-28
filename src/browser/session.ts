import type { BrowserContext, Locator, Page } from "playwright";
import { launchPersistentBrowser } from "./launch.js";
import { LOGGED_IN_HINT_LABELS, LOGIN_HINT_LABELS } from "./selectors.js";

let sharedContext: BrowserContext | null = null;

type LoginStatePage = {
  locator(selector: string): {
    innerText(): Promise<string>;
  };
};

export async function getSharedContext(headed = true): Promise<BrowserContext> {
  if (!sharedContext) {
    sharedContext = await launchPersistentBrowser(headed);
  }
  return sharedContext;
}

export async function openPage(url: string, headed = true): Promise<Page> {
  const context = await getSharedContext(headed);
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return page;
}

export function guessLoggedInFromText(bodyText: string): boolean {
  const clipped = bodyText.slice(0, 5000);
  const hasLoginPrompt = LOGIN_HINT_LABELS.some((label) => clipped.includes(label));
  const hasWorkspaceHint = LOGGED_IN_HINT_LABELS.some((label) => clipped.includes(label));
  return hasWorkspaceHint && !hasLoginPrompt;
}

export async function guessLoggedIn(page: LoginStatePage): Promise<boolean> {
  const bodyText = (await page.locator("body").innerText().catch(() => "")).slice(0, 5000);
  return guessLoggedInFromText(bodyText);
}

export async function resetBrowserSession(): Promise<void> {
  if (!sharedContext) {
    return;
  }

  await sharedContext.close();
  sharedContext = null;
}
