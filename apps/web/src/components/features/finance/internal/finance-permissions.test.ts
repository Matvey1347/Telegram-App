import { describe, expect, it } from "vitest";
import { financePermissions } from "./finance-permissions";

const allowed = (permissionKeys: string[], isOwner = false) =>
  Object.entries(financePermissions({ isOwner, permissionKeys })).filter(([, value]) => value).map(([name]) => name);

describe("financePermissions", () => {
  it.each([
    ["finance.view", []],
    ["finance.create", ["canCreate"]],
    ["finance.editOwn", ["canEdit"]],
    ["finance.editAny", ["canEdit"]],
    ["finance.deleteOwn", ["canDelete"]],
    ["finance.deleteAny", ["canDelete"]],
    ["finance.manage", ["canManageCategories"]],
  ])("maps %s", (key, expected) => {
    expect(allowed([key])).toEqual(expected);
  });

  it("allows everything to the owner and nothing before the access loads", () => {
    expect(allowed([], true)).toEqual(["canCreate", "canEdit", "canDelete", "canManageCategories"]);
    expect(Object.values(financePermissions(undefined))).toEqual([false, false, false, false]);
  });
});
