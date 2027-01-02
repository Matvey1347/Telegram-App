import { describe, expect, it } from "vitest";
import { parseRegionalLinks } from "./parse-regional-links";
import { regionalPaste, regionalPasteChannels } from "./regional-paste.fixture";

describe("regional links paste", () => {
  it("identifies named links, duplicates and lines needing attention", () => {
    expect(parseRegionalLinks(`Киев - https://t.me/+Abcdefgh
Харьков — t.me/+Ijklmnop
Одесса: https://t.me/+Qrstuvwx
Львов, t.me/+Yzabcdef
Днепр https://t.me/+Ghijklmn
Полтава
https://t.me/+Opqrstuv

Повтор - https://t.me/joinchat/Abcdefgh
непонятная строка`, ["t.me/+Ijklmnop"])).toEqual({
      links: [
        { name: "Киев", url: "https://t.me/+Abcdefgh" },
        { name: "Одесса", url: "https://t.me/+Qrstuvwx" },
        { name: "Львов", url: "t.me/+Yzabcdef" },
        { name: "Днепр", url: "https://t.me/+Ghijklmn" },
        { name: "Полтава", url: "https://t.me/+Opqrstuv" },
      ],
      duplicates: [
        { name: "Харьков", url: "t.me/+Ijklmnop" },
        { name: "Повтор", url: "https://t.me/joinchat/Abcdefgh" },
      ],
      unrecognized: ["непонятная строка"],
    });
  });
});

it("keeps commas that are part of the link", () => {
  expect(parseRegionalLinks("Киев, https://t.me/channel?start=a,b").links).toEqual([
    { name: "Киев", url: "https://t.me/channel?start=a,b" },
  ]);
});

it("accepts links without channel names for Telegram resolution", () => {
  expect(parseRegionalLinks("https://t.me/channelone\nhttps://t.me/channeltwo")).toEqual({
    links: [
      { name: "", url: "https://t.me/channelone" },
      { name: "", url: "https://t.me/channeltwo" },
    ],
    duplicates: [],
    unrecognized: [],
  });
});

it("reads all 24 channels of a purchase message with three channels per row", () => {
  expect(parseRegionalLinks(regionalPaste)).toEqual({
    links: regionalPasteChannels,
    duplicates: [],
    unrecognized: ["✅ Закуп «@sampleManager залив 8 грн 01.01.2027» створено", "🔗 Посилань: 24 / 24"],
  });
});

it.each([
  ["a vertical bar inside a name", "Київ | Репортер - https://t.me/+Abcdefgh | Одеса | Репортер - https://t.me/+Ijklmnop",
    [["Київ | Репортер", "https://t.me/+Abcdefgh"], ["Одеса | Репортер", "https://t.me/+Ijklmnop"]]],
  ["a comma between channels", "Київ - t.me/+Abcdefgh, Одеса - t.me/+Ijklmnop",
    [["Київ", "t.me/+Abcdefgh"], ["Одеса", "t.me/+Ijklmnop"]]],
  ["usernames and no spaces around the bar", "Київ - @kyiv_news|Одеса - @odesa_news",
    [["Київ", "@kyiv_news"], ["Одеса", "@odesa_news"]]],
  ["names after the links", "https://t.me/+Abcdefgh - Київ | https://t.me/+Ijklmnop - Івано-Франківськ",
    [["Київ", "https://t.me/+Abcdefgh"], ["Івано-Франківськ", "https://t.me/+Ijklmnop"]]],
  ["links without names", "https://t.me/+Abcdefgh | https://t.me/+Ijklmnop",
    [["", "https://t.me/+Abcdefgh"], ["", "https://t.me/+Ijklmnop"]]],
])("splits a row with %s", (_, text, expected) => {
  expect(parseRegionalLinks(text)).toEqual({ links: expected.map(([name, url]) => ({ name, url })), duplicates: [], unrecognized: [] });
});

it("keeps text after the last link visible as not recognized", () => {
  expect(parseRegionalLinks("Київ - https://t.me/+Abcdefgh нова")).toEqual({
    links: [{ name: "Київ", url: "https://t.me/+Abcdefgh" }], duplicates: [], unrecognized: ["нова"],
  });
});
