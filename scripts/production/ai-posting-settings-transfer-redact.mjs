import { createHash } from "node:crypto";

/** Keys whose values are never printed, at any depth. */
export const sensitiveKey =
  /token|secret|password|passwd|cookie|session|api.?key|credential|authorization|bearer/iu;

const fingerprint = (value) =>
  createHash("sha256")
    .update(JSON.stringify(value) ?? "null")
    .digest("hex")
    .slice(0, 12);
export const masked = (value) =>
  `<скрыто: ${(JSON.stringify(value) ?? "").length} симв., sha256 ${fingerprint(value)}>`;

/** Redacts credentials in URLs, token-like query values, bearer/JWT tokens and bot tokens in text. */
export function redact(text) {
  return String(text)
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/giu, "$1<скрыто>@")
    .replace(
      /([?&](?:token|key|secret|sig|signature|access_token|auth)=)[^&\s)"]+/giu,
      "$1<скрыто>",
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/giu, "$1 <скрыто>")
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/gu,
      "<скрыт JWT>",
    )
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/gu, "<скрыт токен бота>");
}

/** Copy of a value with sensitive keys masked and every string redacted, recursively. */
export function redactDeep(value, key = "") {
  if (key && sensitiveKey.test(key)) return masked(value);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        redactDeep(item, name),
      ]),
    );
  return typeof value === "string" ? redact(value) : value;
}
