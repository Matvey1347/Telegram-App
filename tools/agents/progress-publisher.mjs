// Development-only: who may deploy the owner's progress site, and when the watcher
// has anything to do. Never imported by application runtime.
// Publisher = the primary (non-worktree) checkout, or the one named by NEXELOQ_PUBLISHER_ROOT.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const WATCH_INTERVAL_S = 300; // 5 minutes: polling of the git ref, work only on change
export const LAUNCHD_LABEL = "com.nexeloq.progress-watch";

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const git = (root, args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export function isPublisherCheckout(root, env = process.env) {
  if (env.NEXELOQ_PUBLISHER_ROOT) return real(env.NEXELOQ_PUBLISHER_ROOT) === real(root);
  try {
    // A linked worktree has its own git dir; the primary checkout's equals the common one.
    return real(resolve(root, git(root, ["rev-parse", "--git-dir"]))) === real(resolve(root, git(root, ["rev-parse", "--git-common-dir"])));
  } catch { return false; }
}

const firstLine = (e) => String(e.stderr ?? e.message).split("\n")[0].slice(0, 160);

// The watcher runs from a checkout that nothing else updates, so it fast-forwards
// origin/main itself. A dirty tree or a diverged branch is never touched: the result
// says why, and the caller records it so the stale checkout is visible.
export function refreshCheckout(root, { ref = "origin/main" } = {}) {
  const run = (args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();
  try { run(["fetch", "--quiet", "origin", "main"]); } catch (e) { return { ok: false, reason: `fetch: ${firstLine(e)}` }; }
  try {
    const target = run(["rev-parse", ref]);
    if (run(["rev-parse", "HEAD"]) === target) return { ok: true, sha: target, moved: false };
    if (run(["status", "--porcelain", "--untracked-files=no"]) !== "") return { ok: false, reason: "dirty: uncommitted changes, update skipped" };
    run(["merge", "--ff-only", "--quiet", ref]);
    return { ok: true, sha: target, moved: true };
  } catch (e) { return { ok: false, reason: `update: ${firstLine(e)}` }; }
}

// One watcher tick. The ref poll is the only work when nothing moved: no collection, no deploy.
// New SHAs coalesce (publish always uses the latest); pending (failed/capped) is retried.
export function watchTick({ sha, handledSha, pending, publish }) {
  if (!sha) return "offline";
  if (sha === handledSha && !pending) return "idle";
  return publish();
}

export function launchdPlist({ node, script, root, home = homedir() }) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The wrapper updates the checkout first (best effort), then runs the watcher once.
  const wrapper = join(root, "tools", "agents", "progress-publisher-main.sh");
  const args = ["/bin/sh", wrapper, root, node].map((a) => `<string>${esc(a)}</string>`).join("");
  // No log files: output goes to /dev/null so nothing is collected on disk.
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LAUNCHD_LABEL}</string>
<key>ProgramArguments</key><array>${args}</array>
<key>EnvironmentVariables</key><dict><key>NEXELOQ_PUBLISHER_ROOT</key><string>${esc(root)}</string><key>HOME</key><string>${esc(home)}</string><key>PATH</key><string>${esc([dirname(node), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(":"))}</string></dict>
<key>WorkingDirectory</key><string>${esc(root)}</string>
<key>StartInterval</key><integer>${WATCH_INTERVAL_S}</integer>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>/dev/null</string>
<key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
`;
}

// Private Railway host (progress.nexeloq.com) is the only place the site is published.
// A failure is reported to the caller, which keeps the snapshot pending and retries identical bytes.
export function progressHostPublisher({ env = process.env, home = homedir(), read = readFileSync, run = execFileSync } = {}) {
  const origin = env.PROGRESS_HOST_URL ?? "https://progress.nexeloq.com";
  let secret = env.PROGRESS_PUBLISH_SECRET;
  if (!secret) {
    try { secret = read(join(home, ".config", "nexeloq-agents", "railway-frontends", "progress-publish.secret"), "utf8").trim(); } catch { /* not configured */ }
  }
  return (siteDir, last = 1) => {
    if (!secret) return "no-secret";
    try {
      run(process.execPath, [env.PROGRESS_PUBLISH_SCRIPT ?? join(dirname(fileURLToPath(import.meta.url)), "progress-publish.mjs"), siteDir, origin, String(last)],
        { env: { ...env, PROGRESS_PUBLISH_SECRET: secret }, stdio: ["ignore", "ignore", "pipe"] });
      return "host-published";
    } catch (e) {
      return `host-failed: ${String(e.stderr ?? e.message).split("\n")[0].slice(0, 120)}`;
    }
  };
}
