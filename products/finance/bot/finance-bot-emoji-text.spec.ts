import { GROSHLY_EMOJI } from "@consumer-finance/api/catalog/groshly-emoji-set";
import {
  emojiMark,
  renderEmojiText,
} from "@consumer-finance/bot/finance-bot-emoji-text";

describe("finance bot emoji text", () => {
  const icon = {
    type: "unicode",
    value: GROSHLY_EMOJI.wallet[0],
    telegramCustomEmojiId: GROSHLY_EMOJI.wallet[1],
  };

  it("renders custom emoji entities with UTF-16 offsets", () => {
    const { text, entities } = renderEmojiText(
      `Hi 😀 ${emojiMark(icon, "💰")} Cash`,
      true,
    );
    expect(text).toBe(`Hi 😀 ${GROSHLY_EMOJI.wallet[0]} Cash`);
    expect(entities).toEqual([
      {
        type: "custom_emoji",
        offset: "Hi 😀 ".length,
        length: GROSHLY_EMOJI.wallet[0].length,
        custom_emoji_id: GROSHLY_EMOJI.wallet[1],
      },
    ]);
  });

  it("falls back to the plain emoji when the set is disabled", () => {
    const result = renderEmojiText(`${emojiMark(icon, "💰")} Cash`, false);
    expect(result).toEqual({ text: `${GROSHLY_EMOJI.wallet[0]} Cash` });
  });

  it("falls back when the entity has no custom id or no icon", () => {
    expect(renderEmojiText(`${emojiMark(null, "💰")} A`, true)).toEqual({
      text: "💰 A",
    });
    expect(
      renderEmojiText(
        emojiMark(
          { type: "unicode", value: "🏠", telegramCustomEmojiId: null },
          "💰",
        ),
        true,
      ),
    ).toEqual({ text: "🏠" });
  });

  it("keeps text without marks unchanged", () => {
    expect(renderEmojiText("plain", true)).toEqual({ text: "plain" });
  });
});
