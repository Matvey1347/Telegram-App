import { describe, expect, it } from "vitest";
import { creativeClient, followOwnLinks, ownLinkCount, placementLinkId, type AdSaleClientLink } from "../../ad-sale-client-link";

const chosen: AdSaleClientLink = { advertiserId: "client-1", linkId: "a", label: "Cooking", own: {} };

describe("placement links in restored drafts", () => {
  it("carries each selected destination to the next post of that placement only", () => {
    const choice = { ...chosen, urls: { a: "t.me/a", b: "t.me/b" }, own: { p2: "b" } };
    expect(creativeClient(choice, "client-1", ["p1"], 2).url).toBe("t.me/a");
    expect(creativeClient(choice, "client-1", ["p2"], 2).url).toBe("t.me/b");
    expect(creativeClient(choice, "client-2", ["p2"], 2).url).toBeUndefined();
  });

  it("moves an own link with its publication and forgets it when that is not certain", () => {
    const at = (channelId: string, day: number) => ({ key: `placement:${channelId}:${day}`, channelId });
    const own = (links: Record<string, string>, before: ReturnType<typeof at>[], after: ReturnType<typeof at>[], ids = ["c1", "c2"]) =>
      followOwnLinks({ ...chosen, own: links }, before, after, ids).own;
    expect(own({ "placement:c2:1": "b" }, [at("c1", 1), at("c2", 1)], [at("c1", 1), at("c1", 2), at("c2", 1), at("c2", 2)])).toEqual({ "placement:c2:1": "b", "placement:c2:2": "b" });
    expect(own({ "placement:c2:1": "b", "placement:c2:2": "b" }, [at("c2", 1), at("c2", 2)], [at("c2", 2)])).toEqual({ "placement:c2:2": "b" });
    // No day for a moment: the link waits, unless the channel itself is gone.
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [at("c2", 3)])).toEqual({ "placement:c2:3": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1)], [], ["c1"])).toEqual({});
    // Several days with different links, or one without: nobody knows which goes to the new day.
    expect(own({ "placement:c2:1": "b", "placement:c2:2": "a" }, [at("c2", 1), at("c2", 2)], [at("c2", 3)])).toEqual({});
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1), at("c2", 2)], [at("c2", 1), at("c2", 2), at("c2", 3)])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 1), at("c2", 2)], [])).toEqual({});
    // A draft opened without a day: the window has not seen the publication, or has shown another one before.
    expect(own({ "placement:c2:1": "b" }, [], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [], [at("c1", 3), at("c2", 3)])).toEqual({ "placement:c2:3": "b" });
    expect(own({ "placement:c2:1": "b" }, [at("c2", 9)], [])).toEqual({ "placement:c2:1": "b" });
    expect(own({ "placement:c2:1": "b" }, [], [], ["c1"])).toEqual({});
    const same = { ...chosen, own: { "placement:c2:1": "b" } };
    expect(followOwnLinks(same, [at("c2", 1)], [at("c2", 1)], ["c2"])).toBe(same);
  });

  it("sends the placement's own link, else the deal's, and never another client's", () => {
    const choice = { ...chosen, own: { p2: "b", p3: "" } };
    expect(["p1", "p2", "p3"].map(key => placementLinkId(choice, "client-1", key, 3))).toEqual(["a", "b", undefined]);
    expect(placementLinkId(choice, "client-2", "p1", 3)).toBeUndefined();
  });

  it("drops a publication's own link once it is the only one and the switch is gone", () => {
    const override = { ...chosen, own: { p1: "b" } };
    expect(placementLinkId(override, "client-1", "p1", 2)).toBe("b");
    expect(placementLinkId(override, "client-1", "p1", 1)).toBe("a");
    expect(placementLinkId({ ...override, linkId: "" }, "client-1", "p1", 1)).toBeUndefined();
    expect(ownLinkCount(override, ["p1"])).toBe(0);
    expect(ownLinkCount({ ...override, own: { p1: "b", gone: "b" } }, ["p1", "p2"])).toBe(1);
  });
});
