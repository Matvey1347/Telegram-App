// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import ru from "./ui-text/ru";

/** Owner: «в CRM есть моменты без переводов». Every CRM and chat text goes through a dictionary. */
const roots = ["components/features/growth/ad-sales", "components/features/growth/ad-campaigns", "components/chat", "components/features/telegram/telegram", "components/features/telegram/telegram-bots", "components/features/finance/internal", "components/features/operations/scheduled-tasks", "components/features/operations/trash", "components/features/telegram/publication-plan-calendar", "components/features/operations/notifications", "components/features/telegram/ai-posting"].map((dir) => path.join(__dirname, "..", dir));
// Advertising screens still without a dictionary. Translate a file, then drop it from here; never add one.
const notTranslatedYet = /ad-campaigns\/(promo-(form|lead-types|post-editor)-|ads-workspace\.|campaign-(form|invite-links|creative|multi-value)-)/;
const visibleAttribute = /^(aria-label|title|placeholder|alt|label|subtitle|description|text|emptyText|errorText|message|confirmLabel|cancelLabel|submitLabel|retryLabel|helperText|hint|loadingLabel|loadingText|actionLabel|buttonLabel|heading|ariaLabel|tip|fieldLabel|allSelectedLabel|editLabel|textPlaceholder|content|channelTitle|value)$/;
const labelProperty = /^(label|compactLabel|title|description|detail|text|message|emptyText)$/;
const english = /[A-Za-z]{2,}/;
const cyrillic = /[А-Яа-яЁёІіЇїЄє]{2,}/;
// Addresses, handles, identifiers and dictionary keys are the same in every language.
const notAText = /^([a-zA-Z]+(\.\w+)+|https?:\/\/\S*|@\S*|policy:\S*|[a-z0-9_.:/-]+|[A-Z0-9_]+)$/;

// A language is named in that language; a bot command and a product name stay as they are.
const sameInEveryLanguage = new Set([
  "English", "Русский", "Українська", "Deutsch", "Español", "/connect_workspace@",
  "Liquid Glass", "Pinterest", "WordPress Photo Directory", "Wikimedia Commons", "Openverse / Wikimedia Commons",
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    if (notTranslatedYet.test(file)) return [];
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.|test-support|-copy\.ts$/.test(entry.name) ? [file] : [];
  });
}

/** `ru ? "…" : "…"` is already bilingual. */
function chosenByLanguage(node: ts.Node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isConditionalExpression(parent) && parent.condition !== child && /\b(ru|isRu|isRussian|russian|locale)\b/i.test(parent.condition.getText())) return true;
  }
  return false;
}

/** The literal ends up on screen: a JSX child or a visible attribute, directly or through `?:`, `??`, `&&`. */
function rendered(node: ts.Node) {
  let child = node;
  let parent = node.parent;
  while (parent && (ts.isParenthesizedExpression(parent)
    || (ts.isConditionalExpression(parent) && parent.condition !== child)
    || (ts.isBinaryExpression(parent) && /^(\?\?|\|\||&&)$/.test(parent.operatorToken.getText()) && parent.right === child))) {
    child = parent;
    parent = parent.parent;
  }
  if (!parent) return false;
  if (ts.isJsxAttribute(parent)) return visibleAttribute.test(parent.name.getText());
  if (!ts.isJsxExpression(parent)) return false;
  return !ts.isJsxAttribute(parent.parent) || visibleAttribute.test(parent.parent.name.getText());
}

/** The sentence of a `tx()` call, also when `?:` picks between two. */
function translated(node: ts.Node) {
  let child = node;
  let parent = node.parent;
  while (ts.isParenthesizedExpression(parent) || (ts.isConditionalExpression(parent) && parent.condition !== child)) {
    child = parent;
    parent = parent.parent;
  }
  return ts.isCallExpression(parent) && parent.expression.getText() === "tx" && parent.arguments[0] === child;
}

function scan() {
  const bare: string[] = [];
  const untranslated: string[] = [];
  const translatedIds: string[] = [];
  for (const file of roots.flatMap(sources)) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const at = (node: ts.Node, text: string) =>
      `${path.basename(file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text.trim().slice(0, 80)}`;
    const visit = (node: ts.Node) => {
      // The API stores and compares these exactly: a switched language must not lose a draft.
      if (ts.isPropertyAssignment(node) && node.name.getText() === "importContext" && /\btx\(/.test(node.initializer.getText())) {
        translatedIds.push(at(node, node.getText()));
      }
      if (ts.isJsxText(node) && !chosenByLanguage(node) && !sameInEveryLanguage.has(node.text.trim()) && (english.test(node.text) || cyrillic.test(node.text))) bare.push(at(node, node.text));
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const text = node.text;
        const parent = node.parent;
        // An English plural ending glued to a translated word: «2 размещениеs».
        const isText = text === "s" || (english.test(text) || cyrillic.test(text)) && !notAText.test(text) && !sameInEveryLanguage.has(text);
        if (translated(node)) {
          if (!ru[text]) untranslated.push(at(node, text));
        } else if (isText && rendered(node) && !chosenByLanguage(node)) {
          bare.push(at(node, text));
        } else if (ts.isPropertyAssignment(parent) && parent.initializer === node && labelProperty.test(parent.name.getText())
          && /^[A-Z].*[a-z]/.test(text) && !sameInEveryLanguage.has(text) && !ru[text]) {
          untranslated.push(at(node, text));
        }
      }
      if (ts.isTemplateExpression(node) && rendered(node) && !chosenByLanguage(node)) {
        const words = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ");
        if (english.test(words) || cyrillic.test(words)) bare.push(at(node, node.getText()));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { bare, untranslated, translatedIds };
}

describe("CRM, chat and advertising texts", () => {
  const found = scan();
  it("has no bare English or Russian string in the markup", () => expect(found.bare).toEqual([]));
  it("has a Russian entry for every translated sentence and label", () => expect(found.untranslated).toEqual([]));
  it("never translates an identifier the API matches", () => expect(found.translatedIds).toEqual([]));
});
