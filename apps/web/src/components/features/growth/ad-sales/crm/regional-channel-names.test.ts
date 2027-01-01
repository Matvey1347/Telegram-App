import { describe, expect, it } from "vitest";
import { regionsFromChannelTitles, defaultRegionalChannel } from "./regional-channel-names";

describe("regional channel names", () => {
  it("removes the shared channel-name prefix and keeps the region visible", () => {
    expect(regionsFromChannelTitles(["Репортёр Київ", "Репортёр Суми", "Репортёр Дніпро"]))
      .toEqual(["Київ", "Суми", "Дніпро"]);
  });

  it("keeps full names if there is no shared prefix", () => {
    expect(regionsFromChannelTitles(["Київ", "Суми"])).toEqual(["Київ", "Суми"]);
  });

  it("removes a shared suffix as well as a shared prefix", () => {
    expect(regionsFromChannelTitles(["Репортёр Київ Новини", "Репортёр Суми Новини"]))
      .toEqual(["Київ", "Суми"]);
  });

  it("selects Kyiv when present and otherwise selects the first channel", () => {
    expect(defaultRegionalChannel(["Суми", "Київ", "Дніпро"])).toBe(1);
    expect(defaultRegionalChannel(["Суми", "Дніпро"])).toBe(0);
  });
});
