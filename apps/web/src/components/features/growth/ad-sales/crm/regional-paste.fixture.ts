/** A purchase message in the shape clients forward it: a heading, a counter and three channels per row. The links are made up. */
export const regionalPasteNames = [
  "Київ", "Одеса", "Полтава", "Миколаїв", "Житомир", "Чернігів", "Ужгород", "Львів", "Вінниця",
  "Запоріжжя", "Івано-Франківськ", "Кременчук", "Суми", "Черкаси", "Херсон", "Кривий Ріг", "Кропивницький", "Тернопіль",
  "Чернівці", "Рівне", "Хмельницький", "Луцьк", "Харків", "Дніпро",
];
const hashes = ["aB-", "c_D", "-eF"];
export const regionalPasteChannels = regionalPasteNames.map((name, index) => ({
  name, url: `https://t.me/+Fake${hashes[index % 3]}${String(index).padStart(2, "0")}-x_Zz9Mi`,
}));
const rows = Array.from({ length: 8 }, (_, row) => regionalPasteChannels.slice(row * 3, row * 3 + 3)
  .map(({ name, url }) => `${name} - ${url}`).join(" | "));
export const regionalPaste = `✅ Закуп «@sampleManager залив 8 грн 01.01.2027» створено\n\n🔗 Посилань: 24 / 24\n\n${rows.join("\n")}\n`;
