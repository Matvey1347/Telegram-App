import { describe, expect, it } from "vitest";
import {
  isTelegramInviteLink,
  normalizeTelegramInviteLink,
  telegramInviteLinkOptionLabel,
} from "./telegram-invite-link-options";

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

  it("accepts pasted forms the API normalizes and canonicalizes them", () => {
    for (const input of [
      " t.me/+Abc_12 ",
      "https://www.t.me/+Abc_12?utm=1",
      "https://telegram.me/joinchat/Abc_12/",
      "tg://join?invite=Abc_12",
      "+Abc_12",
    ]) {
      expect(isTelegramInviteLink(input)).toBe(true);
      expect(normalizeTelegramInviteLink(input)).toBe("https://t.me/+Abc_12");
    }
    expect(isTelegramInviteLink("https://t.me/channel")).toBe(false);
  });
});
