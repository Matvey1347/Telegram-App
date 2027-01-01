import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { previewHome } from "./dev-ai-posting-config.mjs";

// The owner's stand (http://localhost:3310) runs as a launchd service. T3 Code ends
// every descendant of an agent's session, detached ones too, when its thread is
// settled, so a stack started from an agent's shell lived only as long as that thread.
// launchd is not a descendant of anyone, and KeepAlive brings the stand back after a
// crash, a stray kill or a reboot. docs/local-ai-posting.md.
const LABEL = "com.nexeloq.local-preview";
const DOMAIN = `gui/${process.getuid?.() ?? 0}`;
const TARGET = `${DOMAIN}/${LABEL}`;
const PLIST_FILE = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const WAIT_MS = 40_000;

/** Settings that may be written to the plist: never the agent's session markers, never keys. */
const KEPT_SETTINGS = [
  "NEXELOQ_LOCAL_PREVIEW",
  "NEXELOQ_LOCAL_STATE_DIR",
  "NEXELOQ_LOCAL_PREVIEW_HOME",
  "NEXELOQ_LOCAL_PREVIEW_REFRESH_MINUTES",
  "NEXELOQ_LOCAL_SYNC_HOURS",
  "NEXELOQ_LOCAL_ENV_FILE",
  "NEXELOQ_LOCAL_DATABASE_NAME",
  "NEXELOQ_LOCAL_MEDIA_DIR",
  "NEXELOQ_LOCAL_API_PORT",
  "NEXELOQ_LOCAL_WEB_PORT",
];

/** A test or any other custom home keeps the plain detached launcher and never reaches launchd. */
export const usesPreviewService = (home, { platform = process.platform, userHome = homedir() } = {}) =>
  platform === "darwin" && home === join(userHome, ".config", "nexeloq-agents", "local-preview");

const escapeXml = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const string = (text) => `<string>${escapeXml(text)}</string>`;

export function previewServicePlist({ home, worktree, env }) {
  const variables = {
    PATH: [dirname(process.execPath), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    LANG: "en_US.UTF-8",
    ...Object.fromEntries(KEPT_SETTINGS.filter((name) => env[name]).map((name) => [name, env[name]])),
  };
  const log = string(join(home, "stack.log"));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${string(LABEL)}
<key>ProgramArguments</key><array>${string(process.execPath)}${string("scripts/dev/dev-ai-posting.mjs")}</array>
<key>WorkingDirectory</key>${string(worktree)}
<key>EnvironmentVariables</key><dict>
${Object.entries(variables).map(([name, value]) => `<key>${name}</key>${string(value)}`).join("\n")}
</dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>15</integer>
<key>ExitTimeOut</key><integer>25</integer>
<key>AbandonProcessGroup</key><true/>
<key>ProcessType</key><string>Interactive</string>
<key>SoftResourceLimits</key><dict><key>NumberOfFiles</key><integer>65536</integer></dict>
<key>StandardOutPath</key>${log}
<key>StandardErrorPath</key>${log}
</dict></plist>
`;
}

const systemLaunchctl = (args) => spawnSync("launchctl", args, { encoding: "utf8" });

/** null: not loaded; 0: loaded, no process right now. */
function servicePid(launchctl) {
  const { status, stdout } = launchctl(["print", TARGET]);
  return status === 0 ? Number(/^\s*pid = (\d+)$/mu.exec(stdout)?.[1] ?? 0) : null;
}

export const isPreviewServiceLoaded = () => servicePid(systemLaunchctl) !== null;

async function waitUntil(done, pollMs, problem) {
  const deadline = Date.now() + WAIT_MS;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(problem);
    await delay(pollMs);
  }
}

/** Unloads the service and waits for its launcher to exit. False when it was not loaded. */
export async function stopPreviewService({ launchctl = systemLaunchctl, pollMs = 200 } = {}) {
  if (servicePid(launchctl) === null) return false;
  launchctl(["bootout", TARGET]);
  await waitUntil(() => servicePid(launchctl) === null, pollMs, `Служба ${LABEL} не остановилась`);
  return true;
}

/** `pnpm dev:ai-posting:stop` run from `root`: unloads the service only when `root` is the stand itself. */
export const stopPreviewServiceOf = async (root) =>
  usesPreviewService(previewHome()) && root === join(previewHome(), "worktree") ? stopPreviewService() : false;

/** Starts or restarts the stand. An unchanged service stays loaded, so the stand returns even if the caller dies here. */
export async function startPreviewService(plist, { launchctl = systemLaunchctl, file = PLIST_FILE, pollMs = 200 } = {}) {
  const pid = servicePid(launchctl);
  if (pid !== null && existsSync(file) && readFileSync(file, "utf8") === plist) {
    if (pid) {
      launchctl(["kill", "SIGTERM", TARGET]);
      await waitUntil(() => servicePid(launchctl) !== pid, pollMs, `Лаунчер стенда (PID ${pid}) не остановился`);
    }
    // Skips the pause launchd makes before it restarts a process that has just started.
    launchctl(["kickstart", TARGET]);
    return;
  }
  await stopPreviewService({ launchctl, pollMs });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, plist);
  // Right after an unload launchd can refuse for a moment.
  let result;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    result = launchctl(["bootstrap", DOMAIN, file]);
    if (result.status === 0) return;
    await delay(pollMs * 5);
  }
  throw new Error(`launchd не принял службу ${LABEL}: ${result.stderr?.trim() || `код ${result.status}`}`);
}
