import { publicWebEnvironment } from "@/config/public-env";
import { safeErrorMessage } from "./chunk-load-error";

export function reloadPage() { window.location.reload(); }

/** Existing client log endpoint; no stack, URL, query parameters, or unredacted credentials. */
export async function reportBoundaryError(error: Error) {
  try {
    const { applicationLogsApi } = await import("@/lib/api");
    const name = ["Error", "TypeError", "SyntaxError", "RangeError", "ReferenceError", "ChunkLoadError"].includes(error.name) ? error.name : "Error";
    await applicationLogsApi.createClientLog({
      message: `${name}: ${safeErrorMessage(`${error.name}: ${error.message}`)}`,
      metadata: { source: "error-boundary", buildVersion: publicWebEnvironment.buildVersion || "unknown" },
    });
  } catch { /* Reporting must never stop recovery. */ }
}
