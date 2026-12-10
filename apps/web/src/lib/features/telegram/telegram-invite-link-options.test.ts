import { describe, expect, it } from "vitest";
import {
  isTelegramInviteLink,
  normalizeTelegramInviteLink,
  telegramInviteLinkOptionLabel,
} from "./telegram-invite-link-options";

const BASE = "https://t.me/+Abc_12?utm_content=";
// Length is measured in code points like the API DTO (class-validator MaxLength).
const withCodePoints = (count: number, char: string) =>
  BASE + char.repeat(count - [...BASE].length);

const INVITE_CONTRACT: Array<[string, string | null]> = [
  [" t.me/+Abc_12 ", "https://t.me/+Abc_12"],
  ["https://www.t.me/+Abc_12?utm=1", "https://t.me/+Abc_12"],
  ["https://telegram.me/joinchat/Abc_12/", "https://t.me/+Abc_12"],
  ["t.me/JOINCHAT/Abc_12", "https://t.me/+Abc_12"],
  ["https://t.me:443/+Abc_12", "https://t.me/+Abc_12"],
  ["http://t.me:8080/+Abc_12", null],
  ["tg://join?invite=Abc_12", "https://t.me/+Abc_12"],
  ["+Abc_12", "https://t.me/+Abc_12"],
  [`http://t.me/+${"a".repeat(129)}`, null],
  [`https://t.me/+Abc_12?utm_content=${"u".repeat(512 - "https://t.me/+Abc_12?utm_content=".length)}`, "https://t.me/+Abc_12"],
  [`https://t.me/+Abc_12?utm_content=${"u".repeat(538 - "https://t.me/+Abc_12?utm_content=".length)}`, null],
  [withCodePoints(512, "я"), "https://t.me/+Abc_12"],
  [withCodePoints(513, "я"), null],
  [withCodePoints(512, "😀"), "https://t.me/+Abc_12"],
  [withCodePoints(513, "😀"), null],
  ["https://t.me/channel", null],
  ["https://example.com/+Abc_12", null],
];

describe("Telegram invite-link option presentation", () => {
  it("retains purpose names for option search and accessible text", () => {
    const link = {
      name: "Imported MTProto link",
      isPublicForChannel: true,
      isDefaultForChannel: true,
      isDefaultForBot: true,
    };
    expect(telegramInviteLinkOptionLabel(link)).toBe(
      "Imported MTProto link · Default · Public · Bot",
    );
    expect(isTelegramInviteLink("https://t.me/+Abc_12")).toBe(true);
    expect(isTelegramInviteLink("https://example.com/+Abc_12")).toBe(false);
  });

  it.each(INVITE_CONTRACT)("shared contract: %s", (input, expected) => {
    expect(normalizeTelegramInviteLink(input)).toBe(expected);
    expect(isTelegramInviteLink(input)).toBe(expected !== null);
  });
});
