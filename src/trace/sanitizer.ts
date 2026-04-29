const REDACTED = "[REDACTED]";

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const ID_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;
const QUOTED_KEY_VALUE_RE = /(["'])([^"'\r\n]{1,100})\1([^\S\r\n]*[:：][^\S\r\n]*)(["'])(?:\\.|[^\\\r\n])*?(?:\4|$)/gi;
const CREDENTIAL_KEY_VALUE_RE = /(^|[^A-Za-z0-9_$.-])([A-Za-z0-9_$.-]*(?:authorization|cookie|csrf|xsrf|token|api|key|secret|password|session|auth)[A-Za-z0-9_$.-]*)([^\S\r\n]*[:=：][^\S\r\n]*)(?:"[^"\r\n]*"?|'[^'\r\n]*'?|(?:Bearer|Basic)[^\S\r\n]+[^\s\r\n,;}]+|[^\s\r\n,;}]+)?/gim;

export function sanitizeText(input: string | null | undefined, maxLength = 4000): string | null {
  if (input == null) return null;
  const redacted = redactCredentialKeyValues(input)
    .replace(BEARER_RE, REDACTED)
    .replace(EMAIL_RE, REDACTED)
    .replace(PHONE_RE, REDACTED)
    .replace(ID_RE, REDACTED);

  return redacted.length > maxLength ? `${redacted.slice(0, maxLength)}…[TRUNCATED]` : redacted;
}

function redactCredentialKeyValues(text: string): string {
  return text
    .replace(QUOTED_KEY_VALUE_RE, (match, keyQuote: string, key: string, separator: string, valueQuote: string) => {
      if (!isCredentialKey(key)) return match;
      return `${keyQuote}${key}${keyQuote}${separator}${valueQuote}${REDACTED}${match.endsWith(valueQuote) ? valueQuote : ""}`;
    })
    .replace(CREDENTIAL_KEY_VALUE_RE, (match, prefix: string, key: string, separator: string) => {
      if (!isCredentialKey(key)) return match;
      return `${prefix}${key}${formatRedactedSeparator(separator)}${REDACTED}`;
    })
    .replace(/(Authorization[^\S\r\n]*[:=：][^\S\r\n]*)[^\r\n]*/gi, (_match, prefix: string) => `${formatRedactedPrefix(prefix)}${REDACTED}`)
    .replace(/(Cookie[^\S\r\n]*[:=：][^\S\r\n]*)[^\r\n]*/gi, (_match, prefix: string) => `${formatRedactedPrefix(prefix)}${REDACTED}`);
}

function formatRedactedSeparator(separator: string): string {
  return separator.endsWith(":") ? `${separator} ` : separator;
}

function formatRedactedPrefix(prefix: string): string {
  return prefix.endsWith(":") ? `${prefix} ` : prefix;
}

export function sanitizeHeaders(headers: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key, isCredentialKey(key) ? REDACTED : sanitizeText(value ?? "") ?? ""])
  );
}

export function sanitizeObject(value: unknown): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeObject(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        isCredentialKey(key) ? REDACTED : sanitizeObject(nested)
      ])
    );
  }
  return value;
}

export function isCredentialKey(key: string): boolean {
  const words = credentialKeyWords(key);
  const compact = words.join("");

  return compact === "authorization" ||
    compact === "cookie" ||
    compact === "setcookie" ||
    compact === "csrf" ||
    compact === "csrftoken" ||
    compact === "xcsrf" ||
    compact === "xcsrftoken" ||
    compact === "xsrf" ||
    compact === "xsrftoken" ||
    compact === "xxsrf" ||
    compact === "xxsrftoken" ||
    compact === "accesstoken" ||
    compact === "refreshtoken" ||
    compact === "idtoken" ||
    compact === "token" ||
    compact === "apikey" ||
    compact === "xapikey" ||
    compact === "authtoken" ||
    compact === "xauthtoken" ||
    compact === "clientsecret" ||
    compact === "password" ||
    compact === "session" ||
    words.includes("authorization") ||
    words.includes("cookie") ||
    words.includes("secret") ||
    words.includes("password") ||
    words.includes("session") ||
    (words.includes("api") && words.includes("key")) ||
    (words.includes("auth") && words.includes("token"));
}

function credentialKeyWords(key: string): string[] {
  return key
    .split(".")
    .at(-1)!
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((word) => word !== "x");
}
