import fs from "fs-extra";
import { chromium, type BrowserContext } from "playwright";
import { getChromeProfileDir } from "../utils/paths.js";

export async function launchPersistentBrowser(headed: boolean): Promise<BrowserContext> {
  const userDataDir = getChromeProfileDir();
  await fs.ensureDir(userDataDir);

  return chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: !headed,
    viewport: { width: 1440, height: 960 },
    ignoreHTTPSErrors: false
  });
}
