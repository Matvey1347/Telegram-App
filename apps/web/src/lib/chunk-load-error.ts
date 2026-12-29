/** Browsers and bundlers use different messages when a lazy module cannot be fetched. */
export function isChunkLoadError(error: Error | undefined) {
  return Boolean(error && /ChunkLoadError|CSS_CHUNK_LOAD_FAILED|Loading (?:CSS )?chunk .* failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(`${error.name}: ${error.message}`));
}

const RELOAD_KEY = "nexeloq-chunk-reload";
/** Never reload if storage is unavailable: a loop would strand the user. */
export function claimChunkReload(error: Error | undefined, storage: Pick<Storage, "getItem" | "setItem">) {
  if (!isChunkLoadError(error)) return false;
  try {
    if (storage.getItem(RELOAD_KEY)) return false;
    storage.setItem(RELOAD_KEY, "1");
    return true;
  } catch { return false; }
}

/** Errors can contain signed URLs or credentials; do not send them to the application log. */
export function safeErrorMessage(value: string) {
  return value.replace(/https?:\/\/[^\s]+/gi, "[url]")
    .replace(/\b(token|password|secret|authorization|apikey|api_key)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted]")
    .slice(0, 1000);
}
