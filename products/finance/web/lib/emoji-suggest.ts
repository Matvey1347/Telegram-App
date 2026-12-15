import { emojiIcons } from "@consumer-finance/web/lib/emoji-icons";
import cldrSuggestions from "./emoji-suggestions.generated.json";
import { normalizeEmojiSuggestion } from "./normalize-emoji-suggestion.mjs";

/**
 * Local, offline emoji suggestion for a free-text name. No network call and no
 * AI: a curated stem dictionary, exact emoji-mart names and Unicode CLDR
 * annotations. Unknown text returns null so callers keep their neutral default.
 */
const DICTIONARY: Array<[string, string[]]> = [
  ["🍎", ["фрукт", "яблок", "яблу", "груш", "банан", "fruit", "apple", "banana"]],
  ["🥦", ["овоч", "овощ", "vegetable", "veggie", "salad", "салат"]],
  ["🛒", ["продукт", "супермаркет", "grocer", "supermarket", "магазин", "market$"]],
  ["🍽️", ["еда", "їжа", "food", "ресторан", "restaurant", "обед", "обід", "dinner", "lunch", "кафе$", "cafe"]],
  ["☕", ["кофе", "кава", "кав'", "coffee", "латте", "latte"]],
  ["🍕", ["пицц", "піца", "піцу", "pizza", "фастфуд", "fastfood", "burger", "бургер"]],
  ["🍺", ["пиво", "пиво$", "beer", "бар$", "alcohol", "алкогол", "вино$", "wine"]],
  ["🚗", ["машин", "авто$", "автомоб", "car", "бензин", "паливо", "fuel", "gas", "парков", "parking"]],
  ["🚌", ["транспорт", "transport", "автобус", "метро", "bus", "metro", "проезд", "проїзд"]],
  ["🚕", ["такси", "таксі", "taxi", "uber", "bolt"]],
  ["✈️", ["самолет", "самолёт", "літак", "авіа", "авиа", "flight", "airline", "перелет", "перелёт", "travel", "путешеств", "подорож", "відпустк", "отпуск", "vacation", "trip"]],
  ["🏠", ["дом", "дім", "квартир", "аренд", "оренд", "rent", "home$", "house", "ипотек", "іпотек", "mortgage"]],
  ["💡", ["коммунал", "комунал", "электр", "електр", "свет$", "світло", "utilit", "electric", "газ$"]],
  ["📱", ["телефон", "связь", "зв'язок", "мобіл", "мобил", "phone", "mobile", "интернет", "інтернет", "internet"]],
  ["🔁", ["подписк", "підписк", "subscription", "netflix", "spotify"]],
  ["🛍️", ["одежд", "одяг", "clothes", "shopping", "покупк", "шопинг", "шопінг", "обув", "взутт", "shoes"]],
  ["💊", ["здоров", "аптек", "лекарств", "ліки", "health", "pharmacy", "medic", "врач", "лікар", "doctor", "стоматолог", "dentist"]],
  ["🎬", ["кино", "кіно", "movie", "cinema", "развлечен", "розваги", "entertainment", "игры", "игра", "ігри", "гра", "game"]],
  ["💼", ["зарплат", "salary", "работа", "робота", "work$", "доход", "дохід", "income", "премия", "премія", "bonus"]],
  ["🎁", ["подар", "gift", "present", "праздник", "свято"]],
  ["📚", ["книг", "book$", "учеб", "навчан", "education", "курс", "course", "школ", "school", "универ", "універ"]],
  ["🏋️", ["спорт", "sport", "gym", "тренаж", "фитнес", "фітнес", "fitness"]],
  ["🐶", ["собак", "пес$", "dog", "питомц", "улюбленц", "pet", "кот", "кіт", "cat", "корм"]],
  ["👶", ["дети", "діти", "дитин", "ребен", "ребён", "kid", "child", "baby", "игрушк", "іграшк", "toy"]],
  ["💇", ["красот", "краса", "beauty", "парикмахер", "перукар", "salon", "салон"]],
  ["🎓", ["стипенд", "scholarship"]],
  ["🏦", ["банк", "bank", "накоплен", "накопич", "savings", "кредит", "credit", "loan", "заем", "заём", "позик"]],
  ["💵", ["налич", "готівк", "cash"]],
  ["💳", ["карта", "карт$", "card"]],
  ["🧾", ["налог", "податк", "tax", "штраф", "fine$"]],
  ["🔧", ["ремонт", "repair", "сервис", "сервіс", "service"]],
  ["🌴", ["пляж", "пляжу", "beach", "море$", "sea"]],
  ["📈", ["инвест", "інвест", "invest", "акци", "stock", "crypto", "крипт"]],
];

const NEUTRAL_TOKEN = /[^\p{L}\p{M}\p{N}']+/u;
const APOSTROPHES = /[\u2019\u02BC\u2018`]/g;
const PREFIX_MIN_STEM = 4; // shorter stems must match a whole word (card ≠ car)

let exactNames: Map<string, string> | null = null;
function exactNameMap() {
  if (!exactNames) {
    exactNames = new Map();
    for (const item of emojiIcons)
      if (!exactNames.has(item.name)) exactNames.set(item.name, item.emoji);
  }
  return exactNames;
}

function tokens(text: string) {
  return text.normalize("NFC").toLowerCase().replace(APOSTROPHES, "'").split(NEUTRAL_TOKEN).filter(Boolean);
}

const localized: Readonly<Record<string, string>> = cldrSuggestions;
let segmenter: Intl.Segmenter | undefined;

function localizedTerm(key: string) {
  if (Object.hasOwn(localized, key)) return localized[key];
  if (/^[a-z]{4,}s$/u.test(key)) {
    const singular = key.slice(0, -1);
    if (Object.hasOwn(localized, singular)) return localized[singular];
  }
  return null;
}

function localizedEmoji(text: string) {
  const phrase = normalizeEmojiSuggestion(text);
  const exact = localizedTerm(phrase);
  if (exact) return exact;
  if (!segmenter && typeof Intl.Segmenter === "function") {
    segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  }
  const words = segmenter
    ? Array.from(segmenter.segment(phrase)).filter((part) => part.isWordLike)
    : Array.from(phrase.matchAll(/[\p{L}\p{M}\p{N}']+/gu), (match) => ({
        index: match.index,
        segment: match[0],
      }));
  for (let start = 0; start < words.length; start++) {
    for (let end = Math.min(start + 3, words.length - 1); end >= start; end--) {
      const last = words[end];
      const term = phrase.slice(words[start].index, last.index + last.segment.length);
      const emoji = localizedTerm(term);
      if (emoji) return emoji;
    }
  }
  return null;
}

/** A stem ending in "$" matches only the whole word (or its plural "s"). */
function stemScore(word: string, rawStem: string) {
  const whole = rawStem.endsWith("$");
  const stem = whole ? rawStem.slice(0, -1) : rawStem;
  if (word === stem || word === `${stem}s`) return stem.length + 100;
  if (!whole && stem.length >= PREFIX_MIN_STEM && word.startsWith(stem))
    return stem.length;
  return 0;
}

export function suggestEmoji(text: string): string | null {
  const words = tokens(text);
  if (!words.length) return null;
  for (const word of words) {
    let best = 0;
    let hit: string | null = null;
    for (const [emoji, stems] of DICTIONARY)
      for (const stem of stems) {
        const score = stemScore(word, stem);
        if (score > best) {
          best = score;
          hit = emoji;
        }
      }
    if (hit) return hit;
  }
  const names = exactNameMap();
  const joined = words.join(" ");
  const phrase = names.get(joined);
  if (phrase) return phrase;
  for (const word of words) {
    const hit = names.get(word);
    if (hit) return hit;
  }
  return localizedEmoji(text);
}
