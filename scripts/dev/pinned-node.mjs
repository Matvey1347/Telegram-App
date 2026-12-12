// Runs a Node-based CLI (jest) under the Node major pinned in .nvmrc.
// Node 24.x segfaults inside V8's mark-compact GC during the long single-process
// `jest --runInBand` run (exit 139, no summary). CI and Railway already use
// .nvmrc, so local runs must use the same major instead of whatever is default.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { constants, homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function pinnedVersion(nvmrcText) {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(nvmrcText.trim());
  if (!match) throw new Error(".nvmrc does not contain a Node version");
  return { major: Number(match[1]), text: match[0].replace(/^v/, "") };
}

function parts(name) {
  return name.replace(/^v/, "").split(".").map(Number);
}

/** Highest installed `v<major>.x.y` directory name, or null. */
export function pickInstalled(names, major) {
  const candidates = names.filter(
    (n) => /^v\d+\.\d+\.\d+$/.test(n) && parts(n)[0] === major,
  );
  candidates.sort((a, b) => {
    const [pa, pb] = [parts(a), parts(b)];
    return pa[1] - pb[1] || pa[2] - pb[2];
  });
  return candidates.at(-1) ?? null;
}

/**
 * @returns {{ node: string } | { error: string }} node executable to use.
 */
export function resolveNode({
  pinnedMajor,
  currentVersion,
  execPath,
  nvmDir,
  list = readdirSync,
  exists = existsSync,
}) {
  if (Number(currentVersion.split(".")[0]) === pinnedMajor)
    return { node: execPath };
  const root = join(nvmDir, "versions", "node");
  const found = exists(root) ? pickInstalled(list(root), pinnedMajor) : null;
  if (found) return { node: join(root, found, "bin", "node") };
  return {
    error:
      `Node ${currentVersion} is not supported for tests (needs ${pinnedMajor}.x from .nvmrc; ` +
      `Node 24 crashes jest with SIGSEGV). Run: nvm install ${pinnedMajor} && nvm use`,
  };
}

function main() {
  const [bin, ...args] = process.argv.slice(2);
  if (!bin) throw new Error("usage: pinned-node.mjs <package-bin> [args...]");
  const { major } = pinnedVersion(
    readFileSync(join(repoRoot, ".nvmrc"), "utf8"),
  );
  const resolved = resolveNode({
    pinnedMajor: major,
    currentVersion: process.versions.node,
    execPath: process.execPath,
    nvmDir: process.env.NVM_DIR || join(homedir(), ".nvm"),
  });
  if ("error" in resolved) {
    console.error(resolved.error);
    process.exit(1);
  }
  // Run the package-manager shim (it sets NODE_PATH) with the pinned node first in PATH.
  const shim = join(process.cwd(), "node_modules", ".bin", bin);
  const env = {
    ...process.env,
    PATH: `${dirname(resolved.node)}${delimiter}${process.env.PATH ?? ""}`,
  };
  const result = spawnSync(shim, args, { stdio: "inherit", env });
  if (result.error) throw result.error;
  process.exit(result.status ?? 128 + (constants.signals[result.signal] ?? 1));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
