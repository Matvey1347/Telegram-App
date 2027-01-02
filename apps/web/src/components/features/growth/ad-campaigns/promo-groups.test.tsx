import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Promo } from "@/lib/api";
import { PromosSection } from "./ads-workspace-promos";
import { groupPromos } from "./promo-groups";

vi.mock("@/components/features/telegram/telegram/telegram-post-preview", () => ({
  TelegramPostPreview: ({ text }: { text: string }) => <div>{text}</div>,
}));

const anna = { id: "anna", displayName: "Anna" };
const boris = { id: "boris", displayName: "Boris" };
const promo = (id: string, more: Partial<Promo>) => ({ id, title: id, text: `post ${id}`, ...more }) as Promo;
const client = (id: string, advertiser: Promo["advertiser"] = null) => promo(id, { isClient: true, advertiser });
const lead = (id: string, leadTypes: string[], advertiser: Promo["advertiser"] = null) => promo(id, { isLeads: true, leadTypes, advertiser });
const outline = (groups: ReturnType<typeof groupPromos>): unknown[] => groups.map((group) => [
  group.type ?? group.owner?.name ?? "-", group.promos.length, ...(group.owners ? [outline(group.owners)] : []),
]);

it("puts client promos under their clients, those without a client last", () => {
  expect(outline(groupPromos([client("1"), client("2", boris), client("3", anna), client("4", boris)], "client")))
    .toEqual([["Anna", 1], ["Boris", 2], ["-", 1]]);
});

it("never makes a client group out of our channel a client promo still keeps", () => {
  const moved = promo("1", { isClient: true, advertiser: null, telegramChannel: { id: "x", title: "Our channel" } as Promo["telegramChannel"] });
  expect(outline(groupPromos([moved, client("2")], "client"))).toEqual([["-", 2]]);
  expect(outline(groupPromos([{ ...moved, isClient: false, isLeads: true, leadTypes: ["News"] }], "type"))).toEqual([["News", 1, [["Our channel", 1]]]]);
});

it("puts leads creatives under their types and then their owners, and those without a type straight under their clients", () => {
  const promos = [lead("1", [], anna), lead("6", []), lead("7", [], anna), lead("2", ["Sales"]), lead("3", ["News"], boris), lead("4", ["news"]), lead("5", ["News", "Sales"], boris)];
  expect(outline(groupPromos(promos, "type"))).toEqual([
    ["News", 3, [["Boris", 2], ["-", 1]]],
    ["Sales", 2, [["Boris", 1], ["-", 1]]],
    ["Anna", 2],
    ["-", 1],
  ]);
});

it("keeps one group when the list is filtered by its type", () => {
  expect(outline(groupPromos([lead("1", ["News", "Sales"])], "type", "sales"))).toEqual([["Sales", 1]]);
});

const handlers = { onEdit: vi.fn(), onDelete: vi.fn(), onToggleArchive: vi.fn(), onToggleClient: vi.fn() };
const section = (promos: Promo[], loading = false) =>
  <PromosSection promos={promos} loading={loading} error={null} access={null} grouping="client" {...handlers} />;

it("folds a group, keeps its count, and keeps it folded after the list is read again", () => {
  const promos = [client("1", anna), client("2", boris), client("3", boris)];
  const { rerender } = render(section(promos));
  const group = () => screen.getByRole("button", { name: "Boris 2" });
  expect(group()).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(group());
  expect(screen.queryByText("post 2")).toBeNull();
  expect(screen.getByText("post 1")).toBeInTheDocument();
  rerender(section([], true));
  rerender(section(promos));
  expect(group()).toHaveAttribute("aria-expanded", "false");
});

it("folds and unfolds all groups at once", () => {
  render(section([client("1", anna), client("2", boris)]));
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(screen.queryByText(/^post/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  expect(screen.getAllByText(/^post/)).toHaveLength(2);
});

it("shows creatives without a type under their client, with no heading above it, and folds them with the rest", () => {
  render(<PromosSection promos={[lead("1", ["News"], boris), lead("2", [], anna)]} loading={false} error={null} access={null} grouping="type" {...handlers} />);
  expect(screen.queryByText("No type")).toBeNull();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2);
  expect(screen.getByRole("heading", { level: 2, name: "News 1" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "Anna 1" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(screen.getByRole("button", { name: "Anna 1" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText(/^post/)).toBeNull();
});
