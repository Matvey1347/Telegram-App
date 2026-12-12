#!/usr/bin/env node
// Development-only: free disk used by idle agent worktrees. T3 Code keeps one
// worktree per thread and each one gets its own node_modules (~1 GB). Removes
// node_modules/.next/dist only (never source or git state) from worktrees whose
// git metadata and files were not touched for MINUTES (default 120).
import { existsSync, readFileSync, rmSync, statSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = process.env.T3_WORKTREES ?? join(homedir(), ".t3", "worktrees");
const minutes = Number(process.argv[2] ?? 120);
const cutoff = Date.now() - minutes * 60_000;
const skip = new Set((process.env.KEEP_WORKTREES ?? process.env.T3CODE_THREAD_ID ?? "").split(",").filter(Boolean));

function recentlyTouched(dir) {
  const gitFile = join(dir, ".git");
  let gitdir = null;
  try { gitdir = /^gitdir: (.*)$/m.exec(readFileSync(gitFile, "utf8"))?.[1] ?? null; } catch {}
  for (const f of gitdir ? ["index", "HEAD", "logs/HEAD"].map((p) => join(gitdir, p)) : []) {
    try { if (statSync(f).mtimeMs > cutoff) return true; } catch {}
  }
  const stack = [[dir, 0]];
  while (stack.length) {
    const [d, depth] = stack.pop();
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === ".next") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) { if (depth < 3) stack.push([p, depth + 1]); }
      else { try { if (statSync(p).mtimeMs > cutoff) return true; } catch {} }
    }
  }
  return false;
}

let cleaned = 0;
for (const project of readdirSync(root)) {
  const base = join(root, project);
  for (const name of readdirSync(base)) {
    const dir = join(base, name);
    if ([...skip].some((id) => name.includes(id.replace(/^mcp:/, "")))) continue;
    if (!existsSync(join(dir, "node_modules")) || recentlyTouched(dir)) continue;
    for (const rel of ["node_modules", "apps/web/node_modules", "apps/api/node_modules", "apps/web/.next", "apps/api/dist"]) {
      rmSync(join(dir, rel), { recursive: true, force: true });
    }
    cleaned += 1;
  }
}
console.log(`cleaned ${cleaned} idle worktrees (idle > ${minutes} min)`);
