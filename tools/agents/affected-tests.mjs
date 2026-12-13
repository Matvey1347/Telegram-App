import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

// Graphify affected relations, traversed in reverse at file granularity.
const relations = new Set("calls indirect_call references imports imports_from dynamic_import re_exports inherits extends implements uses mixes_in embeds defines requires".split(" "));

const runners = [
  ["apps/api/src/", ["pnpm", "test:api", "--runTestsByPath"], "apps/api"],
  ["products/finance/api/", ["pnpm", "test:api", "--runTestsByPath"], "apps/api"],
  ["products/finance/bot/", ["pnpm", "test:api", "--runTestsByPath"], "apps/api"],
  ["apps/web/src/", ["pnpm", "test:web"], "apps/web"],
  ["products/finance/web/", ["pnpm", "test:web"], "apps/web"],
  ["products/finance/web/", ["pnpm", "--filter", "@telegram-system/finance-web", "exec", "vitest", "run"], "apps/standalone/finance/web"],
  ["apps/standalone/finance/web/src/", ["pnpm", "--filter", "@telegram-system/finance-web", "exec", "vitest", "run"], "apps/standalone/finance/web"],
  ["apps/standalone/finance/api/src/", ["pnpm", "--filter", "finance-api", "test", "--runTestsByPath"], "apps/standalone/finance/api"],
  ["tools/", ["node", "--test"], "."],
  ["scripts/", ["node", "--test"], "."],
];

export function affectedFiles(graph, paths, root) {
  const files = new Map(graph.nodes.filter(node => node.source_file)
    .map(node => [node.id, relative(root, resolve(root, node.source_file))]));
  const covered = new Set(files.values());
  const uncovered = paths.filter(path => /\.(?:[cm]?[jt]sx?|prisma)$/.test(path) &&
    !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path) && !covered.has(path));
  if (uncovered.length) {
    throw new Error(`Incomplete test graph for: ${uncovered.join(", ")}. Update Graphify or run the full relevant suites.`);
  }
  const dependents = new Map();
  for (const edge of graph.links) {
    if (!relations.has(edge.relation)) continue;
    const source = files.get(edge.source);
    const target = files.get(edge.target);
    if (!source || !target || source === target) continue;
    if (!dependents.has(target)) dependents.set(target, new Set());
    dependents.get(target).add(source);
  }

  const affected = new Set(paths);
  for (const file of affected) {
    for (const dependent of dependents.get(file) ?? []) affected.add(dependent);
  }
  return [...affected].sort();
}

function shellArg(value) {
  return /^[\w./:@-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
}

export function testCommands(paths) {
  const commands = new Map();
  for (const path of paths) {
    for (const [prefix, args, cwd] of runners) {
      const pattern = cwd === "." ? /\.test\.[cm]?js$/ :
        args.includes("--runTestsByPath") ? /\.spec\.ts$/ : /\.(test|spec)\.tsx?$/;
      if (!path.startsWith(prefix) || !pattern.test(path)) continue;
      const command = args.join(" ");
      if (!commands.has(command)) commands.set(command, []);
      commands.get(command).push(shellArg("./" + relative(cwd, path)));
    }
  }
  return [...commands].map(([command, files]) => [command, ...files].join(" "));
}

function gitPaths(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.error?.message ?? result.stderr.trim());
  return result.stdout.split("\0").filter(Boolean);
}

export function printAffectedTests(root, args) {
  const [mode, ...rest] = args;
  const fromDiff = !mode || mode === "--diff";
  if (fromDiff && rest.length > 1) throw new Error("Usage: tests --diff [base | base...head]");
  const paths = fromDiff
    ? gitPaths(root, ["diff", "--name-only", "-z", "--no-renames", "--end-of-options", rest[0] ?? "HEAD", "--"])
    : (mode === "--" ? rest : args).map(path => relative(root, resolve(root, path)));
  if (fromDiff && !rest[0]) paths.push(...gitPaths(root, ["ls-files", "-z", "--others", "--exclude-standard"]));

  const graphPath = join(root, "graphify-out", "graph.json");
  if (!existsSync(graphPath)) throw new Error("Graph missing. Run node tools/agents/graph.mjs seed.");
  const graph = JSON.parse(readFileSync(graphPath, "utf8"));
  const files = affectedFiles(graph, paths, root).filter(path => existsSync(join(root, path)));
  const commands = testCommands(files);
  console.log(commands.length ? commands.join(" &&\n") : "# No affected test files found.");
}
