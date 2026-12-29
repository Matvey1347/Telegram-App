/** Browsers and bundlers use different messages when a lazy module cannot be fetched. */
export function isChunkLoadError(error: Error | undefined) {
  return Boolean(error && /ChunkLoadError|Loading chunk .* failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(`${error.name}: ${error.message}`));
}
