import { describe, expect, it } from "vitest";
import { parseRegionalLinks } from "./parse-regional-links";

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
