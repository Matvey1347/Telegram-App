import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BottomBar, bottomBarItems } from "./bottom-bar";
import { createActionsFor, createHrefForSlot } from "./create-actions";
import { CreateSheet } from "./create-sheet";

vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const kinds = (isOwner: boolean, ...permissionKeys: string[]) =>
  createActionsFor({ isOwner, permissionKeys }).map((action) => action.kind);

describe("bottom bar", () => {
  it("fills the place of a closed section with the next allowed one", () => {
    expect(bottomBarItems({ canViewAdmin: false }).map((item) => item.href)).toEqual(["/", "/ad-campaigns", "/telegram-posts", "/finance"]);
    const limited = bottomBarItems({ canViewAdmin: false, effectivePermissionKeys: ["posts.view", "posts.viewCalendar", "channels.view"], effectiveFeatureIds: [] });
    expect(limited.map((item) => item.href)).not.toContain("/finance");
    expect(limited.map((item) => item.href)).not.toContain("/ad-campaigns");
  });

  it("marks the current section and shows ＋ only when something can be created", () => {
    const onCreate = vi.fn();
    const { rerender } = render(<BottomBar pathname="/finance" access={{ canViewAdmin: false }} createOpen={false} onCreate={onCreate} />);
    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "navigation.create" }));
    expect(onCreate).toHaveBeenCalledOnce();
    rerender(<BottomBar pathname="/finance" access={{ canViewAdmin: false }} createOpen={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("＋ actions", () => {
  it("offers only what the member may create", () => {
    expect(kinds(true)).toEqual(["sale", "purchase", "mutual-promotion", "post", "expense", "income", "transfer"]);
    expect(kinds(false, "posts.create", "finance.view")).toEqual(["post"]);
    expect(kinds(false, "finance.create")).toEqual(["expense", "income", "transfer"]);
    expect(createActionsFor(undefined)).toEqual([]);
  });

  // Each key is the one the API requires to create that record.
  it.each([
    ["adSales.sales.create", ["sale"]],
    ["advertising.create", ["purchase", "mutual-promotion"]],
    ["posts.create", ["post"]],
    ["finance.create", ["expense", "income", "transfer"]],
  ])("%s alone opens only its own actions", (permission, expected) => {
    expect(kinds(false, permission)).toEqual(expected);
  });

  it("offers nothing to a member who may manage or edit but not create", () => {
    expect(kinds(false, "adSales.sales.manage")).toEqual([]);
    expect(kinds(false, "adSales.sales.editAny", "advertising.editAny", "posts.manage", "posts.editAny", "posts.schedule", "finance.editAny", "finance.executeTransactions")).toEqual([]);
  });

  it("carries a channel and a time to the window, and opens a post under that channel", () => {
    const slot = { channelId: "city", at: "2026-12-22T10:00:00.000Z" };
    const href = (kind: string) => createHrefForSlot(createActionsFor({ isOwner: true, permissionKeys: [] }).find((action) => action.kind === kind)!, slot);
    const query = "create-channel=city&create-at=2026-12-22T10%3A00%3A00.000Z";
    expect(href("sale")).toBe(`/ad-sales/sales?create-new=sale&${query}`);
    expect(href("mutual-promotion")).toBe(`/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion&${query}`);
    expect(href("post")).toBe(`/telegram-posts/city/editor?${query}&create-new=post`);
  });

  it("carries only a day when the channel and time are still to choose", () => {
    const href = (kind: string) => createHrefForSlot(createActionsFor({ isOwner: true, permissionKeys: [] }).find((action) => action.kind === kind)!, { channelId: null, day: "2026-12-26" });
    expect(href("sale")).toBe("/ad-sales/sales?create-new=sale&create-day=2026-12-26");
    expect(href("mutual-promotion")).toBe("/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion&create-day=2026-12-26");
    expect(href("post")).toBe("/telegram-posts?postView=editor&create-new=post");
  });

  it("links to the page that owns the window and closes on Escape", () => {
    const onClose = vi.fn();
    render(<CreateSheet open actions={createActionsFor({ isOwner: true, permissionKeys: [] })} onClose={onClose} />);
    expect(screen.getByRole("link", { name: "navigation.create.purchase" })).toHaveAttribute("href", "/ad-campaigns?section=campaigns&create-new=purchase");
    expect(screen.getByRole("link", { name: "navigation.create.income" })).toHaveAttribute("href", "/finance?create-new=income");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
