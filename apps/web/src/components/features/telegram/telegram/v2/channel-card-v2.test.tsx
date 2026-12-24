import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TelegramChannel } from "@/lib/api";
import { channelSpend } from "../channel-economics-summary";
import { ChannelCardV2, ChannelsSummaryV2 } from "./channel-card-v2";

vi.mock("../channel-settings-modal", () => ({
  ChannelSettingsModal: () => <div role="dialog">Settings</div>,
}));

const channel = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    title: `Channel ${id}`,
    currentSubscribersCount: 1200,
    photoUrl: `https://example.test/${id}.jpg`,
    adminLinks: [{ id: "a" }],
    preview: {
      canPostMessages: true,
      financialSummary: {
        assetEconomics: {
          currency: "USD",
          revenue: 500,
          adSpend: 1000,
          purchasePrice: 0,
          paybackPercent: 50,
          estimatedAdsRemaining: 4,
          remainingToBreakEven: 500,
          formatPricing: {
            currency: "USD",
            h24: { estimatedPrice: 25, expectedViews: 900, postsSampleCount: 5 },
            h48: { estimatedPrice: 40, expectedViews: 1100, postsSampleCount: 5 },
            permanent: { estimatedPrice: null, expectedViews: null, postsSampleCount: 1 },
          },
        },
      },
    },
    ...extra,
  }) as unknown as TelegramChannel;

const handlers = {
  onSync: vi.fn(),
  onArchive: vi.fn(),
  onDelete: vi.fn(),
  onEditAnalysis: vi.fn(),
  onDeleteAnalysis: vi.fn(),
};

describe("ChannelCardV2", () => {
  it("sums the same subscriber number the cards show", () => {
    const item = channel("1", { currentSubscribersCount: 500 });
    (item.preview as unknown as Record<string, unknown>).audience = { subscribersCount: 700 };
    render(<ChannelsSummaryV2 channels={[item]} />);
    expect(screen.getByText(/500 subscribers · 1 channel$/)).toBeInTheDocument();
  });

  it("counts spend like the classic card at the boundaries", () => {
    expect(channelSpend(100, 50)).toBe(150);
    expect(channelSpend(null, undefined)).toBe(0);
    expect(channelSpend(-20, 50)).toBe(50);
    expect(channelSpend(Number.NaN, "7")).toBe(7);
  });

  it("shows photo, payback, format prices and content horizon", () => {
    const { container } = render(<ChannelCardV2 channel={channel("1")} {...handlers} />);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("1.jpg");
    expect(screen.getByRole("meter", { name: "Payback" })).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText(/earned 500 USD of 1\.000 USD/i)).toBeInTheDocument();
    expect(screen.getByText(/4 ads left/)).toBeInTheDocument();
    expect(screen.getByText("25 USD")).toBeInTheDocument();
    expect(screen.getByText("40 USD")).toBeInTheDocument();
    expect(screen.getByText(/1\/3 mature posts/)).toBeInTheDocument();
    expect(screen.getByText(/No planned content/)).toBeInTheDocument();
  });

  it("keeps every item of the old card menu", async () => {
    render(<ChannelCardV2 channel={channel("1")} {...handlers} />);
    await userEvent.click(screen.getByRole("button", { name: "Actions for Channel 1" }));
    for (const item of ["Open channel", "Sync channel", "Settings", "Posts", "Archive channel", "Delete channel"]) {
      expect(screen.getAllByText(item).length).toBeGreaterThan(0);
    }
  });

  it("opens the old metrics on demand", async () => {
    render(<ChannelCardV2 channel={channel("1")} {...handlers} />);
    expect(screen.queryByText("Spend")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Spend")).toBeInTheDocument();
  });

  it("renders 100 channels without any per-card query", () => {
    // No QueryClientProvider: a card that mounted a query would throw.
    const list = Array.from({ length: 100 }, (_, i) => channel(String(i)));
    render(
      <>
        <ChannelsSummaryV2 channels={list} />
        {list.map((item) => <ChannelCardV2 key={item.id} channel={item} {...handlers} />)}
      </>,
    );
    expect(screen.getByText(/120 000 subscribers · 100 channels/)).toBeInTheDocument();
  });

  it("shows a view-only member the numbers without sync, settings or analysis actions", async () => {
    render(
      <>
        <ChannelCardV2 channel={channel("1")} />
        <ChannelCardV2 channel={channel("2", { adminLinks: [] })} />
      </>,
    );
    expect(screen.getAllByRole("meter", { name: "Payback" })).toHaveLength(2);
    expect(screen.getAllByTitle(/^Channel setup \d+%$/)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Open settings|Analyze/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Channel 1" }));
    expect(screen.queryByText("Sync channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  });
});
