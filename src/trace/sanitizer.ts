const REDACTED = "[REDACTED]";
const SENSITIVE_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "access_token",
  "refresh_token",
  "api_key",
  "secret",
  "password",
  "session"
];

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const ID_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;

export function sanitizeText(input: string | null | undefined, maxLength = 4000): string | null {
  if (input == null) return null;
  const clipped = input.length > maxLength ? `${input.slice(0, maxLength)}…[TRUNCATED]` : input;
  return clipped.replace(BEARER_RE, REDACTED).replace(EMAIL_RE, REDACTED).replace(PHONE_RE, REDACTED).replace(ID_RE, REDACTED);
}

export function sanitizeHeaders(headers: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      const lower = key.toLowerCase();
      return [key, SENSITIVE_KEYS.includes(lower) ? REDACTED : sanitizeText(value ?? "") ?? ""];
    })
  );
}

export function sanitizeObject(value: unknown): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeObject(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => {
        const lower = key.toLowerCase();
        return [key, SENSITIVE_KEYS.includes(lower) ? REDACTED : sanitizeObject(nested)];
      })
    );
  }
  return value;
}
