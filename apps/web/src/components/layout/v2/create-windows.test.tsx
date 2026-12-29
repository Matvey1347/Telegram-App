import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CreateWindows } from "./create-windows";

const i18n = vi.hoisted(() => ({ loaded: false, ensureNamespaces: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ ensureNamespaces: i18n.ensureNamespaces, hasNamespaces: () => i18n.loaded }),
}));
vi.mock("@/components/features/growth/ad-sales/ad-sale-create-window", () => ({
  AdSaleCreateWindow: ({ slot }: { slot: { channelId: string } | null }) => <div role="dialog" aria-label="sale">{slot?.channelId}</div>,
}));
vi.mock("@/components/features/growth/ad-sales/pay-leads-modal", () => ({
  PayLeadsModal: ({ channels }: { channels: { id: string }[] }) => <div role="dialog" aria-label="pay leads">{channels.map((channel) => channel.id).join()}</div>,
}));
vi.mock("@/components/features/growth/ad-sales/use-ad-sales-channels", () => ({ useAdSalesChannels: () => ({ channels: [{ id: "city" }] }) }));

vi.mock("@/components/features/growth/ad-campaigns/promotion-create-window", () => ({
  PromotionCreateWindow: ({ slot }: { slot: { channelId: string } | null }) => <div role="dialog" aria-label="promotion">{slot?.channelId}</div>,
}));
vi.mock("@/components/features/finance/internal/finance-create-window", () => ({
  FinanceCreateWindow: () => <div role="dialog" aria-label="finance" />,
}));

beforeEach(() => {
  i18n.loaded = false;
  i18n.ensureNamespaces.mockClear();
});

it("waits for the texts of the window's own page, which other pages do not load", () => {
  const { rerender } = render(<CreateWindows kind="sale" slot={null} onClose={vi.fn()} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(i18n.ensureNamespaces).toHaveBeenCalledWith(expect.arrayContaining(["ad-sales/common"]));
  i18n.loaded = true;
  rerender(<CreateWindows kind="sale" slot={{ channelId: "city", at: "2026-12-22T18:30:00.000Z" }} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "sale" })).toHaveTextContent("city");
});

it("gives the leads payment the channels of the workspace", () => {
  i18n.loaded = true;
  render(<CreateWindows kind="pay-leads" slot={null} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "pay leads" })).toHaveTextContent("city");
});

it("gives the promotion its free place and opens the finance window", () => {
  i18n.loaded = true;
  const { rerender } = render(<CreateWindows kind="mutual-promotion" slot={{ channelId: "city", at: "2026-12-22T18:30:00.000Z" }} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "promotion" })).toHaveTextContent("city");
  rerender(<CreateWindows kind="finance" slot={null} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "finance" })).toBeVisible();
});
