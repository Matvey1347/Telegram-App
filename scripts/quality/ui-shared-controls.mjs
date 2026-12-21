// Shared-controls policy (task 9442): feature code must use the service's shared
// controls (DateInput/TimeInput, CurrencyAmountInput, Select with option icons)
// instead of native date/number inputs and page-local dropdowns.
// Existing violations live in ui-shared-controls-allowlist.json and may only
// shrink: new ones fail `pnpm architecture:check`.
import fs from "node:fs";

export const ALLOWLIST_PATH = new URL(
  "./ui-shared-controls-allowlist.json",
  import.meta.url,
);

const SCOPES = [
  "apps/web/src/",
  "apps/standalone/finance/web/src/",
  "products/finance/web/",
];
// Implementation homes of the shared controls and the consumer Finance UI kit.
const EXEMPT = [
  "apps/web/src/components/ui/",
  "products/finance/web/components/ui/",
];
const MONEY_SCOPE = "apps/web/src/";
const DATE_TYPES = "date|datetime-local|time|month|week";

export const RULES = {
  "native-select": {
    replacement: "`Select` / `CustomSelect` (`@/components/ui/primitives`)",
    priority: "high",
  },
  "native-date-input": {
    replacement: "`DateInput` / `DateRangeInput` / `TimeInput`",
    priority: "high",
  },
  "native-number-input": {
    replacement: "`CurrencyAmountInput` for money; a masked integer `Input` for counts",
    priority: "medium",
  },
  "money-input-without-currency": {
    replacement: "`CurrencyAmountInput` (currency always visible)",
    priority: "medium",
  },
  "select-without-icons": {
    replacement: "`Select` options with `data-icon-emoji|url|fallback` (entity icon helper)",
    priority: "medium",
  },
  "hand-rolled-overlay": {
    replacement: "`Modal` / shared popover; backdrops of layout drawers stay documented",
    priority: "low",
  },
  "browser-dialog": {
    replacement: "`ConfirmActionModal` / `ConfirmDeleteModal`",
    priority: "high",
  },
};

export function inScope(file) {
  return (
    SCOPES.some((root) => file.startsWith(root)) &&
    !EXEMPT.some((root) => file.startsWith(root)) &&
    /\.tsx$/u.test(file) &&
    !/\.(?:test|spec)\.tsx$/u.test(file)
  );
}

/** Source of the JSX opening tag starting at `start`, skipping `>` inside braces/quotes. */
function openingTag(source, start) {
  let depth = 0;
  let quote = "";
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || (char === "`" && depth > 0)) {
      quote = char;
    } else if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if (char === ">" && depth === 0 && source[i - 1] !== "=") {
      return source.slice(start, i + 1);
    }
  }
  return source.slice(start);
}

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

function collect(source, pattern, accept) {
  const found = [];
  for (const match of source.matchAll(pattern)) {
    const tag = openingTag(source, match.index);
    if (accept(tag, match)) found.push({ index: match.index, tag });
  }
  return found;
}

/** Violations as `{rule, line, tag}`; `tag` is the offending source snippet. */
export function inspectUiSharedControls(file, source) {
  if (!inScope(file)) return [];
  const out = [];
  const push = (rule, items) =>
    items.forEach(({ index, tag }) =>
      out.push({ rule, line: lineOf(source, index), tag }),
    );
  const inputType = (re) => (tag) =>
    new RegExp(`\\btype=["'](?:${re})["']`, "u").test(tag);

  push("native-select", collect(source, /<select\b/gu, () => true));
  push(
    "native-date-input",
    collect(source, /<[Ii]nput\b/gu, inputType(DATE_TYPES)),
  );
  push(
    "native-number-input",
    collect(source, /<[Ii]nput\b/gu, inputType("number")),
  );
  if (file.startsWith(MONEY_SCOPE)) {
    push(
      "money-input-without-currency",
      collect(
        source,
        /<Input\b/gu,
        (tag) => /\binputMode=["']decimal["']/u.test(tag),
      ),
    );
  }
  const selects = [...source.matchAll(/<Select\b[\s\S]*?<\/Select>/gu)];
  push(
    "select-without-icons",
    selects
      .filter(
        ([block]) =>
          /<option\b/u.test(block) &&
          !/data-icon|\.\.\.\s*\w*[iI]con/u.test(block) &&
          /\b(?:accounts?|channels?|members?|currenc\w*)\b/iu.test(block),
      )
      .map((match) => ({ index: match.index, tag: "<Select …>" })),
  );
  push(
    "hand-rolled-overlay",
    collect(source, /\bfixed inset-0\b/gu, () => true).map((item) => ({
      ...item,
      tag: "fixed inset-0",
    })),
  );
  push(
    "browser-dialog",
    collect(source, /\bwindow\.(?:confirm|alert|prompt)\(/gu, () => true),
  );
  return out;
}

export function readAllowlist() {
  try {
    return JSON.parse(fs.readFileSync(ALLOWLIST_PATH, "utf8"));
  } catch {
    return {};
  }
}

export function countByRule(violations) {
  const counts = {};
  for (const { rule } of violations) counts[rule] = (counts[rule] ?? 0) + 1;
  return counts;
}

/** Failures for one file: new violations fail, stale allowance must shrink. */
export function uiSharedControlsFailures(file, source, allowlist) {
  const counts = countByRule(inspectUiSharedControls(file, source));
  const allowed = allowlist[file] ?? {};
  const failures = [];
  for (const rule of new Set([...Object.keys(counts), ...Object.keys(allowed)])) {
    const count = counts[rule] ?? 0;
    const max = allowed[rule] ?? 0;
    if (count > max) {
      failures.push(
        `${file} adds ${count - max} ${rule} (${count} vs allowed ${max}); use ${RULES[rule].replacement} (docs/audits/2026-12-21-ui-shared-components.md).`,
      );
    } else if (count < max) {
      failures.push(
        `${file} reduced ${rule} from ${max} to ${count}; lower or remove it in scripts/quality/ui-shared-controls-allowlist.json (pnpm audit:ui-shared-controls --write).`,
      );
    }
  }
  return failures;
}

export function staleAllowlistFiles(allowlist, existingFiles) {
  const files = new Set(existingFiles);
  return Object.keys(allowlist)
    .filter((file) => !files.has(file))
    .map((file) => `${file} no longer exists; remove it from ui-shared-controls-allowlist.json.`);
}
