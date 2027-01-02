import { fireEvent, render, screen } from "@testing-library/react";
import { Landmark, Wallet } from "lucide-react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BottomBar, bottomBarItems } from "./bottom-bar";
import { createActionsFor, createHrefForSlot, createMenuFor } from "./create-actions";
import { CreateSheet } from "./create-sheet";

vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const navigation = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(navigation.search) }));
beforeEach(() => { localStorage.clear(); navigation.search = ""; });

const kinds = (isOwner: boolean, ...permissionKeys: string[]) =>
  createMenuFor({ isOwner, permissionKeys }).map((action) => action.kind);

describe("bottom bar", () => {
  it("does not mark ads active on the promo library", () => {
    render(<BottomBar pathname="/promos" access={{ canViewAdmin: false }} createOpen={false} />);
    expect(screen.queryByRole("link", { current: "page" })).toBeNull();
  });
  it("fills the place of a closed section with the next allowed one", () => {
    expect(bottomBarItems({ canViewAdmin: false }).map((item) => item.href)).toEqual(["/", "/ad-campaigns", "/ad-sales", "/finance"]);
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

  it("returns to the last CRM chat for the active workspace, or the CRM list when none exists", () => {
    const props = { access: { canViewAdmin: false }, createOpen: false, workspaceId: "one", userId: "user" };
    const { rerender } = render(<BottomBar {...props} pathname="/" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales");
    navigation.search = "conversationId=chat-a";
    rerender(<BottomBar {...props} pathname="/ad-sales/inbox" />);
    navigation.search = "";
    rerender(<BottomBar {...props} pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales/inbox?conversationId=chat-a");
    rerender(<BottomBar {...props} workspaceId="two" pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales");
  });

  it("does not save the previous workspace chat when the workspace changes on that page", () => {
    const props = { access: { canViewAdmin: false }, createOpen: false, userId: "user" };
    navigation.search = "conversationId=chat-a";
    const { rerender } = render(<BottomBar {...props} workspaceId="one" pathname="/ad-sales/inbox" />);
    rerender(<BottomBar {...props} workspaceId="two" pathname="/ad-sales/inbox" />);
    navigation.search = "";
    rerender(<BottomBar {...props} workspaceId="two" pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales");
  });

  it("does not replay a create action or restore a chat after access is removed", () => {
    const props = { access: { canViewAdmin: false }, createOpen: false, userId: "user", workspaceId: "one" };
    navigation.search = "conversationId=chat-a&createDeal=1&contactId=client-a";
    const { rerender } = render(<BottomBar {...props} pathname="/ad-sales/inbox" />);
    navigation.search = "";
    rerender(<BottomBar {...props} pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales/inbox?conversationId=chat-a");
    rerender(<BottomBar {...props} access={{ canViewAdmin: false, effectivePermissionKeys: [] }} pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales");
  });

  it("does not restore leads after lead access is removed", () => {
    const props = { access: { canViewAdmin: false }, createOpen: false, userId: "user", workspaceId: "one" };
    const { rerender } = render(<BottomBar {...props} pathname="/ad-sales/leads" />);
    rerender(<BottomBar {...props} access={{ canViewAdmin: false, effectivePermissionKeys: ["adSales.crm.viewAny"] }} pathname="/finance" />);
    expect(screen.getByRole("link", { name: "navigation.crm" })).toHaveAttribute("href", "/ad-sales");
  });
});

describe("＋ actions", () => {
  it("offers only what the member may create", () => {
    expect(kinds(true)).toEqual(["sale", "pay-leads", "mutual-promotion", "finance"]);
    expect(kinds(false, "finance.create", "adSales.sales.create")).toEqual(["sale", "finance"]);
    expect(kinds(false, "finance.view")).toEqual([]);
    expect(createMenuFor(undefined)).toEqual([]);
  });

  // Each key is the one the API requires to create that record; paid requests need the right to edit a sale too.
  it.each([
    ["adSales.sales.create", ["sale"]],
    ["adSales.sales.registerPayment", []],
    ["advertising.create", ["mutual-promotion"]],
    ["posts.create", []],
    ["finance.create", ["finance"]],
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
    expect(href("own-channels")).toBe(`/ad-campaigns?section=mutual-promotion&create-new=own-channels&${query}`);
    expect(href("post")).toBe(`/telegram-posts/city/editor?${query}&create-new=post`);
  });

  it("draws a wallet for the sale and the bank of the side menu for finance", () => {
    const icon = (kind: string) => createMenuFor({ isOwner: true, permissionKeys: [] }).find((action) => action.kind === kind)?.Icon;
    expect(icon("sale")).toBe(Wallet);
    expect(icon("finance")).toBe(Landmark);
  });

  it("keeps the rows of a free slot", () => {
    expect(createActionsFor({ isOwner: true, permissionKeys: [] }).map(({ kind, label }) => [kind, label])).toEqual(expect.arrayContaining([
      ["sale", "navigation.create.sale"], ["mutual-promotion", "navigation.create.mutual"], ["post", "navigation.create.post"],
    ]));
  });

  it("carries only a day when the channel and time are still to choose", () => {
    const href = (kind: string) => createHrefForSlot(createActionsFor({ isOwner: true, permissionKeys: [] }).find((action) => action.kind === kind)!, { channelId: null, day: "2026-12-26" });
    expect(href("sale")).toBe("/ad-sales/sales?create-new=sale&create-day=2026-12-26");
    expect(href("mutual-promotion")).toBe("/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion&create-day=2026-12-26");
    expect(href("post")).toBe("/telegram-posts?postView=editor&create-new=post");
  });

  it("has exactly four rows, links to the page that owns the window and closes on Escape", () => {
    const onClose = vi.fn();
    render(<CreateSheet open actions={createMenuFor({ isOwner: true, permissionKeys: [] })} onClose={onClose} />);
    expect(screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["navigation.create.sale", "/ad-sales/sales?create-new=sale"],
      ["navigation.create.payLeads", "/ad-sales/sales?create-new=pay-leads"],
      ["navigation.create.promotion", "/ad-campaigns?section=mutual-promotion&create-new=mutual-promotion"],
      ["navigation.create.finance", "/finance?create-new=finance"],
    ]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
