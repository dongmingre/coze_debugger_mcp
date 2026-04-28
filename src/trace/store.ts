import fs from "fs-extra";
import path from "node:path";
import { readJsonFile, writePrettyJson } from "../utils/json.js";
import { getRawRunDir, getTracesDir } from "../utils/paths.js";
import type { TraceDocument } from "./schema.js";

export async function ensureRunArtifactsDir(runId: string): Promise<string> {
  const dir = getRawRunDir(runId);
  await fs.ensureDir(dir);
  return dir;
}

export async function saveTrace(trace: TraceDocument): Promise<string> {
  const filePath = path.join(getTracesDir(), `${trace.trace_id}.json`);
  await writePrettyJson(filePath, trace);
  return filePath;
}

export async function loadTrace(traceId: string): Promise<TraceDocument> {
  return readJsonFile<TraceDocument>(path.join(getTracesDir(), `${traceId}.json`));
}
