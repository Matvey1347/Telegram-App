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
  it("ignores promo loading and failures when only the link is used", () => {
    const source = { loading: true, failed: true, promoLoading: true, promoFailed: true, linkLoading: false, linkFailed: false, inviteLink: { id: "link" } as never };
    expect(editSourceProblem([target], new Map([["channel", source]]), false)).toBeNull();
    expect(editSourceProblem([{ ...target, promoId: null }], new Map([["channel", source]]), true)).toBeNull();
  });
  it("allows deliberate later and custom post without a promo", () => {
    expect(editSourceProblem([{ ...target, promoId: null, inviteLinkId: undefined }], new Map(), true)).toBeNull();
    expect(editSourceProblem([{ ...target, inviteLinkId: undefined }], new Map(), false)).toBeNull();
  });
});
