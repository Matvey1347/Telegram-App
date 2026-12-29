import { publicWebEnvironment } from "@/config/public-env";
import { resolveBrowserApiBase } from "@/lib/http/api-base";
import { safeErrorMessage } from "./chunk-load-error";

export function reloadPage() { window.location.reload(); }

/** Existing client log endpoint. Keepalive lets it finish while the failed page reloads. */
export async function reportBoundaryError(error: Error) {
  const name = ["Error", "TypeError", "SyntaxError", "RangeError", "ReferenceError", "ChunkLoadError", "SecurityError", "NotFoundError"].includes(error.name) ? error.name : "Error";
  try {
    await fetch(`${resolveBrowserApiBase(publicWebEnvironment.apiUrl)}/application-logs/client`, {
      method: "POST", credentials: "include", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: `${name}: ${safeErrorMessage(`${error.name}: ${error.message}`)}`,
        metadata: { source: "error-boundary", buildVersion: publicWebEnvironment.buildVersion || "unknown" } }),
    });
  } catch { /* Reporting must never stop recovery. */ }
}
