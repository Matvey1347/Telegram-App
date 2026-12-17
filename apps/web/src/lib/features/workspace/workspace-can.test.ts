import { describe, expect, it } from "vitest";
import { workspaceCan } from "./workspace-can";

describe("workspaceCan", () => {
  it("owner can do everything", () => {
    expect(workspaceCan({ isOwner: true, permissionKeys: [] } as never, "advertising.create")).toBe(true);
  });

  it("investor with view-only keys cannot write", () => {
    const access = { isOwner: false, permissionKeys: ["advertising.view"] } as never;
    expect(workspaceCan(access, "advertising.view")).toBe(true);
    expect(workspaceCan(access, "advertising.create")).toBe(false);
    expect(workspaceCan(access, "advertising.editAny")).toBe(false);
  });

  it("accepts any of several keys", () => {
    const access = { isOwner: false, permissionKeys: ["advertising.editAny"] } as never;
    expect(workspaceCan(access, "advertising.editOwn", "advertising.editAny")).toBe(true);
  });

  it("denies when access is not loaded", () => {
    expect(workspaceCan(undefined, "advertising.view")).toBe(false);
  });
});
