// An error as one short log line, with tokens and credential-bearing URLs removed.
const SECRET_FIELD = /((?:token|secret|password|passwd|api[_-]?key|authorization|credential|cookie)s?["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'[^']*'?|(?:(?:Bearer|Basic)\s+)?[^\s"',;&}]+)/gi;
export const oneLine = (text) => String(text)
  .replace(/(:\/\/)[^\s/@]+@/g, "$1[redacted]@").replace(/(:\/\/[^\s?#"']+[?#])[^\s"']+/g, "$1[redacted]").replace(SECRET_FIELD, "$1[redacted]")
  .replace(/\b(Bearer\s+|gh[a-z]_|github_pat_|sk-|eyJ)[\w.-]{8,}/gi, "[redacted]")
  .replace(/\s+/g, " ").trim().slice(0, 300);
