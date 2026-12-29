import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMenuFor } from "./create-actions";
import { CreateSheet } from "./create-sheet";
import { CreateWindowHost } from "./create-window-host";

const loaded = vi.hoisted(() => ({ times: 0 }));
vi.mock("@/providers/i18n-provider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
// The real windows are heavy and tested on their own; here only what the host asks them for matters.
vi.mock("./create-windows", () => {
  loaded.times += 1;
  return {
    CreateWindows: ({ kind, slot, onClose }: { kind: string; slot: { channelId: string; at: string } | null; onClose: () => void }) => (
      <div role="dialog" aria-label={`window ${kind}`} data-slot={slot ? `${slot.channelId} ${slot.at}` : ""}>
        <button type="button" onClick={onClose}>close window</button>
      </div>
    ),
  };
});

const owner = { isOwner: true, permissionKeys: [] as string[] };
const slot = { channelId: "city", at: "2026-12-22T18:30:00.000Z" };

function Shell({ pathname = "/", access = owner, place = null }: { pathname?: string; access?: typeof owner; place?: typeof slot | null }) {
  const [open, setOpen] = useState(false);
  return (
    <CreateWindowHost pathname={pathname}>
      <button type="button" onClick={() => setOpen(true)}>Add</button>
      <CreateSheet open={open} actions={createMenuFor(access)} onClose={() => setOpen(false)} slot={place} />
    </CreateWindowHost>
  );
}
const row = (name: string) => screen.getByText(name).closest("a, button")!;
const openRow = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(row(name));
};
const windows = () => screen.queryAllByRole("dialog", { name: /^window / });

describe("create windows over the current page", () => {
  beforeEach(() => window.history.replaceState(null, "", "/telegram-channels?tab=all#stats"));

  it("opens every window of the menu where the person is, and leaves the address alone", async () => {
    render(<Shell pathname="/telegram-channels" />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    for (const name of ["navigation.create.sale", "navigation.create.payLeads", "navigation.create.promotion", "navigation.create.finance"]) {
      expect(row(name).tagName).toBe("BUTTON");
      expect(row(name)).not.toHaveAttribute("href");
    }
    expect(windows()).toHaveLength(0);
    fireEvent.click(row("navigation.create.sale"));
    expect(await screen.findByRole("dialog", { name: "window sale" })).toHaveAttribute("data-slot", "");
    // The menu is closed and the page under the window is the same one.
    expect(screen.queryByRole("dialog", { name: "navigation.create" })).toBeNull();
    expect(window.location.href).toMatch(/\/telegram-channels\?tab=all#stats$/);
    fireEvent.click(screen.getByRole("button", { name: "close window" }));
    expect(windows()).toHaveLength(0);
    for (const [name, kind] of [["navigation.create.payLeads", "pay-leads"], ["navigation.create.promotion", "mutual-promotion"], ["navigation.create.finance", "finance"]]) {
      openRow(name);
      expect(await screen.findByRole("dialog", { name: `window ${kind}` })).toBeVisible();
      expect(window.location.href).toMatch(/\/telegram-channels\?tab=all#stats$/);
      fireEvent.click(screen.getByRole("button", { name: "close window" }));
    }
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("does not load the windows until a row is pressed", () => {
    const before = loaded.times;
    render(<Shell />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(loaded.times).toBe(before);
  });

  it("opens from the main page too, with the channel and the time of the free place", async () => {
    render(<Shell pathname="/" place={slot} />);
    openRow("navigation.create.sale");
    expect(await screen.findByRole("dialog", { name: "window sale" })).toHaveAttribute("data-slot", "city 2026-12-22T18:30:00.000Z");
  });

  it("opens one window however many times the row is pressed, also on the page that owns the window", async () => {
    render(<Shell pathname="/ad-sales/sales" />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const sale = row("navigation.create.sale");
    fireEvent.click(sale);
    fireEvent.click(sale);
    fireEvent.click(row("navigation.create.payLeads"));
    await screen.findByRole("dialog", { name: "window sale" });
    expect(windows()).toHaveLength(1);
  });

  it("gives focus back to «Add» when the window closes, wherever the window left it", async () => {
    render(<Shell />);
    const add = screen.getByRole("button", { name: "Add" });
    add.focus();
    openRow("navigation.create.sale");
    const close = await screen.findByRole("button", { name: "close window" });
    close.focus();
    fireEvent.click(close);
    await waitFor(() => expect(add).toHaveFocus());
    // The window is already loaded now, so it opens in the same moment the menu closes.
    openRow("navigation.create.payLeads");
    fireEvent.click(await screen.findByRole("button", { name: "close window" }));
    (document.activeElement as HTMLElement).blur();
    await waitFor(() => expect(add).toHaveFocus());
  });

  it("closes the window when the person leaves the page", async () => {
    const { rerender } = render(<Shell pathname="/finance" />);
    openRow("navigation.create.sale");
    await screen.findByRole("dialog", { name: "window sale" });
    rerender(<Shell pathname="/ad-sales/sales" />);
    expect(windows()).toHaveLength(0);
    // And the next press opens it again.
    openRow("navigation.create.sale");
    expect(await screen.findByRole("dialog", { name: "window sale" })).toBeVisible();
  });

  it("offers no window to a member without the right to create it", () => {
    render(<Shell access={{ isOwner: false, permissionKeys: ["finance.create"] }} />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.queryByText("navigation.create.sale")).toBeNull();
    expect(screen.queryByText("navigation.create.payLeads")).toBeNull();
    expect(screen.queryAllByRole("button").map((button) => button.textContent)).toEqual(["Add", "navigation.create.close", "navigation.create.finance"]);
  });

  it("offers paid requests only together with the right to edit a sale", () => {
    const kinds = (permissionKeys: string[]) => createMenuFor({ isOwner: false, permissionKeys }).map((action) => action.kind);
    expect(kinds(["adSales.sales.registerPayment"])).toEqual([]);
    expect(kinds(["adSales.sales.registerPayment", "adSales.sales.editOwn"])).toEqual(["pay-leads"]);
  });

  it("keeps the old links outside the new shell", () => {
    render(<CreateSheet open actions={createMenuFor(owner)} onClose={() => undefined} />);
    expect(row("navigation.create.sale")).toHaveAttribute("href", "/ad-sales/sales?create-new=sale");
    expect(row("navigation.create.finance")).toHaveAttribute("href", "/finance?create-new=finance");
  });
});
