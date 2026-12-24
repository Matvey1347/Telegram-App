import { describe, expect, it } from "vitest";
import {
  channelOptionIcon,
  entityOptionIcon,
  memberOptionIcon,
} from "./option-icon";

describe("shared option icon helper", () => {
  it("maps unicode and image presentations of an account to Select icon data", () => {
    expect(
      entityOptionIcon({
        name: "Card",
        iconPresentation: { type: "unicode", value: "💳", name: "card" },
      }),
    ).toEqual({
      "data-icon-url": undefined,
      "data-icon-emoji": "💳",
      "data-icon-fallback": "Card",
    });
    expect(
      entityOptionIcon({
        name: "Cash",
        iconPresentation: { type: "image", id: "i", url: "https://cdn.example/i.png" },
      })["data-icon-url"],
    ).toBe("https://cdn.example/i.png");
  });

  it("falls back to the name when no presentation exists", () => {
    expect(entityOptionIcon({ name: "Plain" })).toEqual({
      "data-icon-url": undefined,
      "data-icon-emoji": undefined,
      "data-icon-fallback": "Plain",
    });
  });

  it("maps members by user name and channels by photo and title", () => {
    expect(
      memberOptionIcon({
        user: { name: "Ann" },
        avatarPresentation: { type: "unicode", value: "🦊", name: "fox" },
      }),
    ).toMatchObject({ "data-icon-emoji": "🦊", "data-icon-fallback": "Ann" });
    expect(
      channelOptionIcon({ title: "News", photoUrl: "https://cdn.example/p.jpg" }),
    ).toMatchObject({
      "data-icon-url": "https://cdn.example/p.jpg",
      "data-icon-fallback": "News",
    });
    expect(channelOptionIcon({ title: "No photo" })["data-icon-url"]).toBeUndefined();
  });
});
