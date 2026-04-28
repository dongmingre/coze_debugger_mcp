import { createHash } from "node:crypto";
import fs from "fs-extra";
import type { Page, Response } from "playwright";
import { sanitizeHeaders, sanitizeObject, sanitizeText } from "../trace/sanitizer.js";

export interface NetworkCaptureHandle {
  stop(): Promise<void>;
}

function toUrlHint(rawUrl: string): string {
  const url = new URL(rawUrl);
  return `${url.origin}${url.pathname}`;
}

function toUrlHash(rawUrl: string): string {
  return createHash("sha256").update(rawUrl).digest("hex").slice(0, 16);
}

export async function startNetworkCapture(page: Page, outputPath: string): Promise<NetworkCaptureHandle> {
  const rows: string[] = [];

  const onResponse = async (response: Response): Promise<void> => {
    const request = response.request();
    const responseBody = await response.text().catch(() => null);
    const excerpt = responseBody == null ? null : responseBody.slice(0, 200 * 1024);
    const parsed = excerpt && excerpt.trim().startsWith("{") ? safeJsonParse(excerpt) : excerpt;

    rows.push(
      JSON.stringify({
        id: request.timing().startTime.toString(),
        timestamp: new Date().toISOString(),
        url_hash: toUrlHash(request.url()),
        url_hint: toUrlHint(request.url()),
        method: request.method(),
        resource_type: request.resourceType(),
        status: response.status(),
        request_headers_sanitized: sanitizeHeaders(request.headers()),
        response_body_excerpt_sanitized: sanitizeObject(parsed ?? sanitizeText(excerpt ?? "")),
        matched_reason: null
      })
    );
  };

  page.on("response", onResponse);

  return {
    async stop(): Promise<void> {
      page.off("response", onResponse);
      await fs.outputFile(outputPath, rows.length ? `${rows.join("\n")}\n` : "", "utf8");
    }
  };
}

function safeJsonParse(text: string): unknown | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
