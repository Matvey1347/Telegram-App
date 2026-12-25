import type { TelegramBotRuntimeSummary } from "@telegram-system/shared";
import { runtimeStatusLabel } from "../bot-card-shell";
import type { BotTextKey } from "./use-bot-text";

type Status = { tone: "paid" | "waiting" | "error" | "info" | "muted"; label: BotTextKey; hint?: BotTextKey };

const own = {
  RUNNING: { tone: "paid", label: "botsV2.running" },
  STARTING: { tone: "waiting", label: "botsV2.starting" },
  ERROR: { tone: "error", label: "botsV2.error" },
  STOPPED: { tone: "error", label: "botsV2.stopped" },
} as const satisfies Record<ReturnType<typeof runtimeStatusLabel>, Status>;

/**
 * What the page may honestly say about a bot. A bot of another process (the server's bot seen on a local stand)
 * is never "stopped": this API does not run it, and a database copy erases the state it saved.
 */
export function botStatus(runtime: TelegramBotRuntimeSummary): Status {
  if (runtime.isProcessOwner) return own[runtimeStatusLabel(runtime)];
  const hint = "botsV2.elsewhereHint";
  if (runtime.runtimeStatus === "ERROR") return { tone: "error", label: "botsV2.error", hint };
  if (runtime.environment === "LOCAL") return { tone: "muted", label: "botsV2.onAnotherComputer", hint: "botsV2.unknownHint" };
  return runtime.runtimeStatus === "ACTIVE" && runtime.webhookConnectionStatus === "CONNECTED"
    ? { tone: "info", label: "botsV2.runningOnServer", hint }
    : { tone: "muted", label: "botsV2.onServer", hint: "botsV2.unknownHint" };
}
