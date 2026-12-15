import { describe, expect, it } from "vitest";
import { appendChannelEndingSignature, storedChannelEnding } from "./channel-ending-signature";

const channel = {
  title: "Science",
  username: "science_news",
  presentationIconPresentation: { type: "unicode" as const, value: "📣", telegramCustomEmojiId: "123456789" },
};

describe("channel ending signature", () => {
  it("appends real custom emoji markup and channel link preserving user text", () => {
    expect(appendChannelEndingSignature("Авторский текст  ", channel)).toBe("Авторский текст  \n\n![📣](tg://emoji?id=123456789)  [Science](https://t.me/science_news)");
  });
  it("strips emoji clusters from the linked title and keeps the selected custom emoji", () => {
    const title = "🇺🇦  Листівки 👩🏽‍🎨  щодня  1️⃣ 💝";
    expect(appendChannelEndingSignature("", { ...channel, title }))
      .toBe("![📣](tg://emoji?id=123456789)  [Листівки щодня](https://t.me/science_news)");
  });

  it("never duplicates a signature or an existing channel link", () => {
    const ending = appendChannelEndingSignature("", channel);
    expect(appendChannelEndingSignature(ending, channel)).toBe(ending);
    const existing = "Другой текст https://t.me/science_news";
    expect(appendChannelEndingSignature(existing, channel)).toBe(existing);
  });
  it("uses a normal fallback without custom emoji and refuses absent or unsafe links", () => {
    expect(appendChannelEndingSignature("", { title: "Private", inviteLink: "https://t.me/+hash" })).toBe("📣  [Private](https://t.me/+hash)");
    expect(appendChannelEndingSignature("Original", { inviteLink: "javascript:alert(1)" })).toBe("Original");
    expect(appendChannelEndingSignature("Original", { title: "No link" })).toBe("Original");
  });

  it("prefers the configured main invite link, then falls back to public or description links", () => {
    expect(appendChannelEndingSignature("", {
      title: "Private channel",
      username: "public_name",
      mainInviteLink: "https://t.me/+mainInvite",
    })).toContain("(https://t.me/+mainInvite)");
    expect(appendChannelEndingSignature("", {
      title: "Public channel",
      username: null,
      publicInviteLink: "https://t.me/open_channel",
    })).toContain("(https://t.me/open_channel)");
    expect(appendChannelEndingSignature("", {
      title: "Description link",
      description: "Join us: https://t.me/+fromDescription. More info.",
    })).toContain("(https://t.me/+fromDescription)");
    expect(appendChannelEndingSignature("", {
      title: "Username fallback",
      username: "public_name",
      mainInviteLink: "not a Telegram URL",
    })).toContain("(https://t.me/public_name)");
  });

  it("stores the base ending as empty even when the editor changes its spacing, so the base stays automatic", () => {
    const base = appendChannelEndingSignature("", channel);
    expect(storedChannelEnding(base, base)).toBe("");
    expect(storedChannelEnding(" ![📣](tg://emoji?id=123456789) [Science](https://t.me/science_news)\n", base)).toBe("");
    expect(storedChannelEnding("   ", base)).toBe("");
    expect(storedChannelEnding("Свой текст", base)).toBe("Свой текст");
  });
});
