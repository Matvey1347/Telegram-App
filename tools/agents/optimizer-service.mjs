// Development-only: self-check that the optimizer LaunchAgent is loaded (task 156).
// A plist file on disk is not a running service: after a reboot or a bootout
// launchd forgets it. The dispatcher checks every tick, re-bootstraps once and
// reports "down" when that fails, so the optimizer cannot vanish silently.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const OPTIMIZER_LABEL = "com.nexeloq.optimizer";

const defaultRun = (args) => execFileSync("launchctl", args, { stdio: "ignore" });

// -> "ok" | "bootstrapped" | "missing" (no plist) | "down" (bootstrap failed) | "skipped" (not macOS)
export function ensureOptimizerService({ run = defaultRun, uid = process.getuid?.(), home = homedir(), platform = process.platform, exists = existsSync } = {}) {
  if (platform !== "darwin" || uid === undefined) return "skipped";
  const domain = `gui/${uid}`;
  try { run(["print", `${domain}/${OPTIMIZER_LABEL}`]); return "ok"; } catch {}
  const plist = join(home, "Library", "LaunchAgents", `${OPTIMIZER_LABEL}.plist`);
  if (!exists(plist)) return "missing";
  try { run(["bootstrap", domain, plist]); return "bootstrapped"; } catch { return "down"; }
}
