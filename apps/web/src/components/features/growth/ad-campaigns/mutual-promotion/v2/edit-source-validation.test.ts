import { describe, expect, it } from "vitest";
import { editSourceProblem } from "./edit-source-validation";

const target = { telegramChannelId: "channel", promoId: "promo", inviteLinkId: "link" };

describe("sources for existing promotion edits", () => {
  it("rejects failed or stale selected content", () => {
    expect(editSourceProblem([target], new Map(), true)).toBe("loading");
    expect(editSourceProblem([target], new Map([["channel", { failed: true }]]), true)).toBe("failed");
    expect(editSourceProblem([target], new Map([["channel", { promo: { id: "old" } as never, inviteLink: { id: "link" } as never }]]), true)).toBe("failed");
    expect(editSourceProblem([target], new Map([["channel", { promo: { id: "promo" } as never, inviteLink: { id: "link" } as never }]]), true)).toBeNull();
  });
  it("allows deliberate later and custom post without a promo", () => {
    expect(editSourceProblem([{ ...target, promoId: null, inviteLinkId: null }], new Map(), true)).toBeNull();
    expect(editSourceProblem([{ ...target, inviteLinkId: null }], new Map(), false)).toBeNull();
  });
});
