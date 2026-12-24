// Compact suggestion index from the Unicode CLDR data already shipped for the
// Groshly picker. Unicode License v3: public/emoji-search/LICENSE.
import { readFileSync, writeFileSync } from "node:fs";
import { normalizeEmojiSuggestion } from "../../../products/finance/web/lib/normalize-emoji-suggestion.mjs";

const source = new URL("../../../apps/standalone/finance/web/public/emoji-search/", import.meta.url);
const target = new URL("../../../products/finance/web/lib/emoji-suggestions.generated.json", import.meta.url);
const preferred = Array.from("🍎🥦🛒☕🍕🍺🚗🚌🚕🏠💡📱🔁🎬💼🎁📚🐶👶💇🎓🏦💵💳🧾🔧🌴📈").concat(["🍽️", "✈️", "🛍️", "🏋️"]);
const fruits = new Set("🍇 🍈 🍉 🍊 🍋 🍋‍🟩 🍌 🍍 🥭 🍎 🍏 🍐 🍑 🍒 🍓 🫐 🥝 🥥 🥑".split(" "));
const vegetables = new Set("🍅 🍆 🥔 🥕 🌽 🌶 🫑 🥒 🥬 🥦 🧄 🧅 🫛 🥗 🫜".split(" "));
const terms = new Map();
for (const script of ["latin", "cyrillic", "cjk", "arabic", "other"]) {
  const index = JSON.parse(readFileSync(new URL(`${script}.json`, source), "utf8"));
  for (const [emoji, aliases] of Object.entries(index)) {
    for (const alias of aliases.split(" | ")) {
      const term = normalizeEmojiSuggestion(alias);
      if (!/\p{L}/u.test(term)) continue;
      const candidates = terms.get(term) ?? new Set();
      candidates.add(emoji);
      terms.set(term, candidates);
    }
  }
}

const results = {};
for (const [term, candidates] of terms) {
  const emojis = [...candidates];
  if (emojis.length > 1 && emojis.filter((emoji) => fruits.has(emoji)).length >= emojis.length * 0.75) results[term] = "🍎";
  else if (emojis.length > 1 && emojis.filter((emoji) => vegetables.has(emoji)).length >= emojis.length * 0.75) results[term] = "🥦";
  else if (emojis.length <= 8) {
    const emoji = preferred.find((candidate) => candidates.has(candidate.replace("\uFE0F", "")));
    if (emoji) results[term] = emoji;
  }
}

// Keep the generated JSON compact and stable across runs.
writeFileSync(target, JSON.stringify(Object.fromEntries(Object.entries(results).sort())) + "\n");
