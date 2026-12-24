// Domain maps for agents (development tooling only, never runtime).
//
// Builds one short Markdown map per API domain from the code graph so an agent
// can read "where things live" instead of exploring with grep. Source of truth
// is graphify-out/graph.json (files, symbols, imports); controller routes and
// Prisma model usage are read from the domain's own source files because the
// graph does not carry decorators or schema usage.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const MAX_LINES = 120;
const DOMAIN_RE = /^apps\/api\/src\/domains\/([^/]+)\/([^/]+)\//;
const ROOT_RE = /^apps\/api\/src\/domains\/([^/]+)\/[^/]+$/;
const isSpec = (f) => /\.(spec|test)\.ts$/.test(f);
const isNoise = (f) => isSpec(f) || /\.(dto|module)\.ts$|\/__fixtures__\//.test(f);
const base = (f) => f.split("/").pop();

// Domain of a repo path: "telegram-channels" for domains/telegram/telegram-channels/*,
// "growth" for files directly under domains/growth/, otherwise null.
export function domainOf(file) {
  const m = DOMAIN_RE.exec(file ?? "");
  if (m) return m[2];
  const r = ROOT_RE.exec(file ?? "");
  return r ? r[1] : null;
}

// Invariants come from the full rules (docs/agents/ENGINEERING_RULES.md, the
// former long AGENTS.md) so they never drift from the source.
const INVARIANT_SECTIONS = [
  { heading: "Critical publication business rule", domains: /^(telegram-channels|telegram-bots|telegram-sync|growth|mutual-promotion-folders|cross-promotion-plans|ad-campaigns|telegram-bot-ads|telegram-ad-sales)$/ },
  { heading: "API read models", domains: /.*/ },
];

function section(text, heading) {
  const m = new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`, "m").exec(text);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function invariants(agents, domain) {
  const out = [];
  for (const s of INVARIANT_SECTIONS) {
    if (!s.domains.test(domain)) continue;
    const body = section(agents, s.heading);
    if (body) out.push(`- ${s.heading}: ${body.length > 330 ? `${body.slice(0, 327)}...` : body}`);
  }
  out.push("- Workspace isolation: every query is scoped by workspaceId; Prisma only inside domain services.");
  return out;
}

function routes(repo, file) {
  let src;
  try { src = readFileSync(join(repo, file), "utf8"); } catch { return []; }
  const prefix = /@Controller\(\s*['"`]([^'"`]*)['"`]/.exec(src)?.[1] ?? "";
  const out = [];
  const re = /@(Get|Post|Put|Patch|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)[\s\S]*?\n\s*(?:async\s+)?(\w+)\(/g;
  for (let m; (m = re.exec(src)); ) {
    const line = src.slice(0, m.index).split("\n").length;
    out.push(`${m[1].toUpperCase()} /${[prefix, m[2]].filter(Boolean).join("/")} -> ${m[3]}() ${base(file)}:${line}`);
  }
  return out;
}

function prismaModels(repo, files) {
  const counts = new Map();
  for (const f of files) {
    let src;
    try { src = readFileSync(join(repo, f), "utf8"); } catch { continue; }
    for (const m of src.matchAll(/\b(?:prisma|tx|client)\.([a-z]\w*)\.(?:find|create|update|upsert|delete|count|aggregate|group)/g)) {
      counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name}(${n})`);
}

// Wrap a comma list into lines of at most `width` characters.
function wrap(items, width = 118, indent = "  ") {
  const lines = [];
  let cur = indent;
  for (const it of items) {
    const next = cur === indent ? cur + it : `${cur}, ${it}`;
    if (next.length > width && cur !== indent) { lines.push(cur); cur = indent + it; } else cur = next;
  }
  if (cur !== indent) lines.push(cur);
  return lines;
}

export function buildMaps(graph, { repo = ".", agents = "", sha = "unknown" } = {}) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const links = graph.links ?? graph.edges ?? [];
  const files = new Map(); // domain -> Set(file)
  const symbols = new Map(); // file -> [nodes]
  for (const n of graph.nodes) {
    const f = n.source_file;
    if (!f || n.file_type !== "code") continue;
    if (!symbols.has(f)) symbols.set(f, []);
    if (n.label !== base(f)) symbols.get(f).push(n);
    const d = domainOf(f);
    if (!d) continue;
    if (!files.has(d)) files.set(d, new Set());
    files.get(d).add(f);
  }
  const outbound = new Map(); // domain -> Map(target area -> count)
  const inbound = new Map();
  const bump = (m, d, k) => { if (!m.has(d)) m.set(d, new Map()); m.get(d).set(k, (m.get(d).get(k) ?? 0) + 1); };
  const importers = new Map(); // file -> importing files in same domain
  for (const l of links) {
    if (l.relation !== "imports" && l.relation !== "imports_from") continue;
    const sf = nodes.get(l.source)?.source_file;
    const tf = nodes.get(l.target)?.source_file;
    if (!sf || !tf || sf === tf || isSpec(sf)) continue;
    const sd = domainOf(sf);
    const td = domainOf(tf);
    if (sd && td && sd === td) importers.set(tf, (importers.get(tf) ?? 0) + 1);
    else {
      const infra = /^apps\/api\/src\/(common|prisma|telegram\/shared)\b/.exec(tf)?.[0].replace("apps/api/src/", "");
      const area = td ?? infra ?? (tf.startsWith("packages/shared") ? "packages/shared" : null);
      if (sd && area) bump(outbound, sd, area);
      if (td && sd) bump(inbound, td, sd);
    }
  }

  const maps = {};
  for (const [domain, fileSet] of files) {
    const all = [...fileSet].sort();
    const specs = all.filter(isSpec);
    const controllers = all.filter((f) => f.endsWith(".controller.ts"));
    const core = all.filter((f) => !isNoise(f) && !f.endsWith(".controller.ts"));
    const dirs = new Map();
    for (const f of all) dirs.set(dirname(f), (dirs.get(dirname(f)) ?? 0) + 1);
    const home = [...dirs].sort((x, y) => y[1] - x[1])[0][0];
    const L = [`# Domain map: ${domain}`, `Generated from graph @ ${sha.slice(0, 8)} (${all.length} files, ${specs.length} specs). Read before grep; details via \`graphify query\`.`, `Path: ${home}/`, ""];

    // Entry points: one line per controller with its first routes.
    L.push("## Entry points (controllers)");
    for (const c of controllers.slice(0, 18)) {
      const rs = routes(repo, c);
      L.push(`- ${base(c)}${rs.length ? ` (${rs.length} routes): ${rs.slice(0, 3).map((x) => x.replace(/ -> (\w+)\(\) \S+:(\d+)$/, " $1:$2")).join("; ")}${rs.length > 3 ? "; ..." : ""}` : ""}`);
    }
    if (controllers.length > 18) L.push(`- ... +${controllers.length - 18} more controllers`);
    if (!controllers.length) L.push("- none (internal module, reached via other domains)");

    // Topic clusters cover every file: stem, `*` = has a spec, so "which tests" is answered in place.
    const stemOf = (f) => base(f).replace(/\.(spec\.)?ts$/, "");
    const specStems = new Set(specs.map((s) => stemOf(s)));
    const hasSpec = (f) => [...specStems].some((st) => st === stemOf(f) || st.startsWith(`${stemOf(f)}.`) || st.startsWith(`${stemOf(f)}-`));
    const clusterOf = (f) => {
      const t = stemOf(f).replace(/^telegram-/, "").split(/[-.]/);
      return t.slice(0, t[0] === "managed" || t[0] === "channel" || t[0] === "ai" || t[0] === "post" ? 2 : 1).join("-");
    };
    const clusters = new Map();
    for (const f of all) {
      const c = clusterOf(f);
      if (!clusters.has(c)) clusters.set(c, { src: [], spec: [] });
      if (isSpec(f)) {
        if (![...core].some((x) => stemOf(f) === stemOf(x) || stemOf(f).startsWith(`${stemOf(x)}.`))) clusters.get(c).spec.push(stemOf(f));
      } else if (!f.endsWith(".controller.ts")) clusters.get(c).src.push(f);
    }
    L.push("", "## Topics: files by name prefix (* = has <file>.spec.ts; spec-only names are tests without a same-named source)");
    const order = [...clusters].sort((x, y) => y[1].src.length + y[1].spec.length - (x[1].src.length + x[1].spec.length));
    let budget = MAX_LINES - 30 - L.length;
    for (const [name, c] of order) {
      if (budget < 2) break;
      if (!c.src.length && !c.spec.length) continue;
      const prefix = `telegram-${name}`;
      const items = [...c.src.sort((x, y) => Number(/\.service\.ts$/.test(y)) - Number(/\.service\.ts$/.test(x))).map((f) => `${stemOf(f).replace(prefix, "").replace(/^[-.]/, "") || stemOf(f)}${hasSpec(f) ? "*" : ""}`), ...c.spec.map((s) => `${s.replace(prefix, "").replace(/^[-.]/, "") || s}(test)`)];
      const lines = wrap(items, 118, "  ").slice(0, Math.min(items.length > 40 ? 7 : 3, budget - 1));
      const hidden = items.length - lines.join(",").split(",").length;
      if (hidden > 0) lines[lines.length - 1] += `, ... +${hidden}`;
      L.push(`- ${name} (${items.length}):`, ...lines);
      budget -= 1 + lines.length;
    }

    // Hot spots: where the revenue-critical work lives, found by symbol names in the graph.
    const THEMES = ["publish", "schedul", "reconcil", "claim"];
    L.push("", "## Hot spots (files whose symbols match; top 5 per theme)");
    for (const th of THEMES) {
      const hit = core.map((f) => ({ f, m: (symbols.get(f) ?? []).filter((s) => s.label.toLowerCase().includes(th) && s.label !== base(f)) })).filter((x) => x.m.length || base(x.f).includes(th)).sort((x, y) => y.m.length - x.m.length).slice(0, 5);
      if (hit.length) L.push(`- ${th}: ${hit.map(({ f, m }) => `${base(f)}${m.length ? ` (${m.slice(0, 2).map((s) => s.label.replace(/^\./, "").replace(/\(\)$/, "")).join(", ")})` : ""}`).join("; ")}`);
    }

    const models = prismaModels(repo, all.filter((f) => !isSpec(f)));
    L.push("", "## Prisma models used", models.length ? `  ${models.slice(0, 15).join(", ")}${models.length > 15 ? ", ..." : ""}` : "  none found");
    const top = (m) => [...(m?.get(domain) ?? [])].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k}(${n})`);
    L.push("", "## Neighbors", `  uses: ${top(outbound).join(", ") || "none"}`, `  used by: ${top(inbound).join(", ") || "none"}`);
    L.push("", "## Invariants (docs/agents/ENGINEERING_RULES.md)", ...invariants(agents, domain));
    maps[domain] = `${L.slice(0, MAX_LINES).join("\n")}\n`;
  }
  return maps;
}

export function writeMaps(target, { sha } = {}) {
  const graphPath = join(target, "graphify-out", "graph.json");
  if (!existsSync(graphPath)) return { status: "error", error: "graph.json missing" };
  const graph = JSON.parse(readFileSync(graphPath, "utf8"));
  let agents = "";
  for (const f of ["docs/agents/ENGINEERING_RULES.md", "AGENTS.md"]) {
    try { agents = readFileSync(join(target, f), "utf8"); break; } catch { /* optional */ }
  }
  const maps = buildMaps(graph, { repo: target, agents, sha });
  const dir = join(target, "graphify-out", "maps");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [d, text] of Object.entries(maps)) writeFileSync(join(dir, `${d}.md`), text);
  return { status: "maps", dir, count: Object.keys(maps).length };
}
