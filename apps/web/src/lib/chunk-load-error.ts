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

/** Log only fixed diagnostic messages: arbitrary exception text can contain credentials. */
export function safeErrorMessage(value: string) {
  if (/Loading CSS chunk .* failed|CSS_CHUNK_LOAD_FAILED/i.test(value)) return "Loading CSS chunk failed";
  if (/Loading chunk .* failed|ChunkLoadError/i.test(value)) return "Loading chunk failed";
  if (/Failed to fetch dynamically imported module/i.test(value)) return "Failed to fetch dynamically imported module";
  if (/Importing a module script failed/i.test(value)) return "Importing a module script failed";
  const react = value.match(/Minified React error #(\d+)/i);
  if (react) return `Minified React error #${react[1]}`;
  if (/undefined is not an object/i.test(value)) return "undefined is not an object";
  if (/is not a function/i.test(value)) return "value is not a function";
  if (/Cannot read properties of (undefined|null)/i.test(value)) return "Cannot read properties of null or undefined";
  return "[redacted]";
}
