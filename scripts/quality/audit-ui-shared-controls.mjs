// Reproducible audit of native/page-local controls (task 9442).
//   node scripts/quality/audit-ui-shared-controls.mjs            print the table
//   node scripts/quality/audit-ui-shared-controls.mjs --write    refresh allowlist + docs/audits table
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALLOWLIST_PATH,
  RULES,
  countByRule,
  inspectUiSharedControls,
} from "./ui-shared-controls.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REPORT = "docs/audits/2026-12-21-ui-shared-components.md";
const SOURCE_ROOTS = [
  "apps/web/src",
  "apps/standalone/finance/web/src",
  "products/finance/web",
];
const MONEY_WORDS = /amount|price|sum|cost|budget|salary|fee|rate|payment|expens|balance|сумм|цен|стоим|оплат/iu;
const PROBLEM = {
  "native-select": "native `<select>` (no icons, off-brand)",
  "native-date-input": "browser date/time picker",
  "native-number-input": "native number input",
  "money-input-without-currency": "money field without visible currency",
  "select-without-icons": "entity Select without option icons",
  "hand-rolled-overlay": "page-local fixed overlay/backdrop",
  "browser-dialog": "browser confirm/alert/prompt",
};

function walk(dir, out = []) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!["node_modules", ".next", "dist", "coverage"].includes(entry.name)) walk(rel, out);
    } else if (entry.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

export function runAudit() {
  const rows = [];
  const allowlist = {};
  for (const file of SOURCE_ROOTS.flatMap((dir) => walk(dir)).sort()) {
    const violations = inspectUiSharedControls(
      file,
      fs.readFileSync(path.join(root, file), "utf8"),
    );
    if (!violations.length) continue;
    allowlist[file] = countByRule(violations);
    for (const rule of Object.keys(allowlist[file])) {
      const own = violations.filter((item) => item.rule === rule);
      const money = rule === "native-number-input" && own.some((item) => MONEY_WORDS.test(item.tag));
      rows.push({
        file,
        rule,
        count: own.length,
        lines: own.map((item) => item.line).join(", "),
        priority: money ? "high" : RULES[rule].priority,
      });
    }
  }
  return { rows, allowlist };
}

function table(rows) {
  const order = { high: 0, medium: 1, low: 2 };
  const sorted = [...rows].sort(
    (a, b) => order[a.priority] - order[b.priority] || a.file.localeCompare(b.file),
  );
  return [
    "| File | What is wrong | Lines | Shared replacement | Priority |",
    "| --- | --- | --- | --- | --- |",
    ...sorted.map(
      (row) =>
        `| \`${row.file}\` | ${PROBLEM[row.rule]} ×${row.count} | ${row.lines} | ${RULES[row.rule].replacement} | ${row.priority} |`,
    ),
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { rows, allowlist } = runAudit();
  const markdown = table(rows);
  if (process.argv.includes("--write")) {
    fs.writeFileSync(ALLOWLIST_PATH, `${JSON.stringify(allowlist, null, 2)}\n`);
    const doc = path.join(root, REPORT);
    const text = fs.readFileSync(doc, "utf8");
    const start = "<!-- audit-table:start -->";
    const end = "<!-- audit-table:end -->";
    const head = text.slice(0, text.indexOf(start) + start.length);
    const tail = text.slice(text.indexOf(end));
    fs.writeFileSync(doc, `${head}\n${markdown}\n${tail}`);
    console.log(`Wrote allowlist (${Object.keys(allowlist).length} files) and ${REPORT}.`);
  } else {
    console.log(markdown);
  }
}
