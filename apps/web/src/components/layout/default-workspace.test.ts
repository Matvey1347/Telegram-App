import { describe, expect, it } from "vitest";
import { pickDefaultWorkspaceId } from "./default-workspace";

describe("pickDefaultWorkspaceId", () => {
  it("picks the busier workspace over a first-listed test workspace", () => {
    expect(
      pickDefaultWorkspaceId([
        { id: "test", role: "owner", memberCount: 1 },
        { id: "business", role: "owner", memberCount: 3 },
      ]),
    ).toBe("business");
  });
  it("prefers owner role", () => {
    expect(
      pickDefaultWorkspaceId([
        { id: "shared", role: "member", memberCount: 9 },
        { id: "mine", role: "owner", memberCount: 1 },
      ]),
    ).toBe("mine");
  });
  it("keeps list order on ties and when counts are missing", () => {
    expect(
      pickDefaultWorkspaceId([
        { id: "a", role: "owner" },
        { id: "b", role: "owner" },
      ]),
    ).toBe("a");
  });
});
