import { describe, expect, it } from "vitest";
import { channelName } from "./channel-name";

describe("channelName", () => {
  it("drops emoji and leaves single spaces", () => {
    expect(channelName("💝 Листівки Привітання щодня 💝")).toBe("Листівки Привітання щодня");
    expect(channelName("Жіноча сила🍃")).toBe("Жіноча сила");
    expect(channelName("Жіночі 🌸  Хитрощі | Психологія")).toBe("Жіночі Хитрощі | Психологія");
  });

  it("drops flags, keycaps, skin tones and joined emoji whole", () => {
    expect(channelName("🇺🇦 Новини 1️⃣ дня 👍🏽 👨‍👩‍👧 ❤️")).toBe("Новини дня");
  });

  it("keeps letters, digits and signs that are not emoji", () => {
    expect(channelName("Топ 10: #новини & C++ (24/7)!")).toBe("Топ 10: #новини & C++ (24/7)!");
  });

  it("drops a divider left at the edge by an emoji", () => {
    expect(channelName("🔥 | Гарячі новини — 🔥")).toBe("Гарячі новини");
  });

  it("never returns an empty name", () => {
    expect(channelName("🔥🔥")).toBe("🔥🔥");
    expect(channelName(" 🔥  🔥 ")).toBe("🔥 🔥");
    expect(channelName(undefined)).toBe("");
  });
});
