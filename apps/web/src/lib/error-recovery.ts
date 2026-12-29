import { publicWebEnvironment } from "@/config/public-env";
import { safeErrorMessage } from "./chunk-load-error";

export function reloadPage() { window.location.reload(); }

/** Existing client log endpoint; no stack, URL, query parameters, or unredacted credentials. */
export async function reportBoundaryError(error: Error) {
  try {
    const { applicationLogsApi } = await import("@/lib/api");
    await applicationLogsApi.createClientLog({
      message: `${safeErrorMessage(error.name || "Error")}: ${safeErrorMessage(error.message || "Unknown error")}`,
      metadata: { source: "error-boundary", buildVersion: publicWebEnvironment.buildVersion || "unknown" },
    });
  } catch { /* Reporting must never stop recovery. */ }
}
