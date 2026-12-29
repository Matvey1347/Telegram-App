// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const root = resolve(__dirname, "..");
const CONTROLS = new Set(["Input", "Textarea", "Select", "CustomSelect", "MultiSelect", "DateInput", "DateRangeInput", "TimeInput", "DecimalInput", "IntegerInput",
  "CurrencySelect", "CurrencyAmountInput", "input", "textarea", "select"]);
const FIELDS = new Set(["FormField", "StepField", "Field", "ContactField"]);
const NAMES = new Set(["aria-label", "ariaLabel", "frameLabel", "placeholder"]);
const SELECTS = new Set(["Select", "CustomSelect", "MultiSelect", "CurrencySelect"]);
const NOT_TEXT = /checkbox|radio|file|hidden|range|color/u;

/** Fields without a label in the border, each with the reason. A new form field must not be added here. */
const CLASSIC = "Only the classic design shows it: there the label stands above the field.";
const EXCEPTIONS: Record<string, string> = {
  "features/finance/internal/internal-finance-overview.tsx: DateRangeInput": CLASSIC,
  "features/growth/ad-sales/ad-sale-placement-scope.tsx: DateInput": CLASSIC,
  "features/growth/ad-sales/ad-sales-inventory-modal.tsx: CustomSelect": CLASSIC,
  "features/growth/ad-sales/ad-sales-inventory-modal.tsx: MultiSelect": CLASSIC,
  "features/growth/ad-sales/ad-sales-workspace-hero.tsx: DateRangeInput": CLASSIC,
  "features/telegram/publication-plan-calendar/publication-plan-calendar-page.tsx: CustomSelect": CLASSIC,
  "features/telegram/publication-plan-calendar/publication-plan-calendar-page.tsx: DateRangeInput": CLASSIC,
  "features/growth/ad-sales/crm/crm-inbox-conversation.tsx: textarea": "The message line of a chat, not a form field.",
  "features/telegram/telegram/telegram-text-editor.tsx: textarea": "The text of a post under its toolbar; the form around the editor names it.",
  "features/telegram/telegram/telegram-text-editor-shortcuts-modal.tsx: input": "Catches a key combination in a row that names the command.",
  "layout/global-search-box.tsx: input": "The search line of the page header.",
};

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(path) : path.endsWith(".tsx") && !path.includes(".test.") ? [path] : [];
});

/** The controls of a file that neither stand in a labelled field nor carry a name the shared control can show. */
function unlabelled(path: string) {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, labelled: boolean) => {
    if (ts.isJsxElement(node) && FIELDS.has(node.openingElement.tagName.getText())) labelled = true;
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText();
      const attributes = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map((item) => [item.name.getText(), item.initializer?.getText() ?? ""]));
      // A raw element cannot draw the label itself; a placeholder names a text field, while in a select it is the empty value.
      const named = tag === tag.toLowerCase() ? false : [...NAMES].some((name) => attributes.has(name) && !(name === "placeholder" && (SELECTS.has(tag) || attributes.get(name)!.startsWith('"'))));
      if (CONTROLS.has(tag) && !NOT_TEXT.test(attributes.get("type") ?? "") && !labelled && !named)
        found.push(`${relative(root, path)}: ${tag}`);
    }
    ts.forEachChild(node, (child) => visit(child, labelled));
  };
  visit(source, false);
  return found;
}

it("every form field of the internal app has a label for its border", () => {
  const found = ["features", "icons", "layout"].flatMap((dir) => files(join(root, dir))).flatMap(unlabelled);
  expect([...new Set(found)].sort()).toEqual(Object.keys(EXCEPTIONS).sort());
});
