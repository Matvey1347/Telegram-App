import { beforeEach, describe, expect, it } from "vitest";
import { claimChunkReload, isChunkLoadError, safeErrorMessage } from "./chunk-load-error";

beforeEach(() => sessionStorage.clear());
describe("recovering a missing chunk", () => {
  it.each(["Loading chunk 42 failed", "Loading CSS chunk 42 failed", "Failed to fetch dynamically imported module", "Importing a module script failed", "ChunkLoadError"])("recognizes %s", (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
  });
  it("reloads only once in the same session and ignores other errors", () => {
    expect(claimChunkReload(new Error("ordinary error"), sessionStorage)).toBe(false);
    expect(claimChunkReload(new Error("Loading chunk 42 failed"), sessionStorage)).toBe(true);
    expect(claimChunkReload(new Error("Loading chunk 42 failed"), sessionStorage)).toBe(false);
  });
  it("does not reload when session storage cannot guarantee loop protection", () => {
    expect(claimChunkReload(new Error("Loading chunk 42 failed"), { getItem: () => { throw new Error(); }, setItem: () => {} })).toBe(false);
  });
  it("removes URLs and credentials from diagnostic messages", () => {
    expect(safeErrorMessage("Loading chunk https://example.test/a?token=secret failed; token=secret Bearer abc123")).toBe("Loading chunk failed");
    expect(safeErrorMessage("Password is abcd1234")).toBe("[redacted]");
    expect(safeErrorMessage("Minified React error #418; token=secret")).toBe("Minified React error #418");
    expect(safeErrorMessage("undefined is not an object (evaluating secret.token)")).toBe("undefined is not an object");
  });
});
