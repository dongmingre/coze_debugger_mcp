import os from "node:os";
import path from "node:path";

const baseDir = path.join(os.homedir(), ".coze-debug-mcp");

export function getBaseDataDir(): string {
  return baseDir;
}

export function getChromeProfileDir(): string {
  return path.join(baseDir, "chrome-profile");
}

export function getRawRunsDir(): string {
  return path.join(baseDir, "raw");
}

export function getRawRunDir(runId: string): string {
  return path.join(getRawRunsDir(), runId);
}

export function getTracesDir(): string {
  return path.join(baseDir, "traces");
}

export function getSkillsDir(): string {
  return path.join(baseDir, "skills");
}
