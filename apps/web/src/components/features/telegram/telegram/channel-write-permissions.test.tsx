import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { ChannelAnalyticsActions } from "./channel-analytics/channel-analytics-actions";
import { PostsTable } from "./channel-analytics/channel-analytics-posts-table";
import { ExternalChannelAdAnalysis } from "./external-channel-ad-analysis";
import { TelegramChannelCatalogCard } from "./telegram-channel-catalog-card";
import { adAnalysisPermissions } from "./telegram-channels-permissions";

vi.mock("./channel-settings-modal", () => ({ ChannelSettingsModal: () => null }));
vi.mock("./channel-preview", () => ({
  ChannelPreview: ({ rightAction }: { rightAction: React.ReactNode }) => <div>{rightAction}</div>,
}));
vi.mock("./channel-economics-summary", () => ({ ChannelEconomicsSummary: () => null }));
vi.mock("./channel-traffic-attribution-summary", () => ({ ChannelTrafficAttributionSummary: () => null }));

const access = (...permissionKeys: string[]) => ({ isOwner: false, permissionKeys });
const analysed = {
  id: "c2", title: "External", adminLinks: [],
  preview: { adAnalysis: { latest: { id: "a1", status: "PENDING", price: null, analyzedAt: "2026-12-01" }, historyCount: 1 } },
} as never;

describe("channel write controls", () => {
  it("lets a member change only their own analysis without the any keys", () => {
    const own = { assignedMember: { userId: "u1" } };
    const other = { assignedMember: { userId: "u2" } };
    const seller = adAnalysisPermissions(access("advertising.create", "advertising.editOwn", "advertising.deleteOwn"), "u1");
    expect(seller.canCreate).toBe(true);
    expect([seller.canEdit(own), seller.canDelete(own)]).toEqual([true, true]);
    expect([seller.canEdit(other), seller.canDelete(other)]).toEqual([false, false]);
    const investor = adAnalysisPermissions(access("advertising.view"), "u1");
    expect([investor.canCreate, investor.canEdit(own), investor.canDelete(own)]).toEqual([false, false, false]);
    expect(adAnalysisPermissions(access("advertising.editAny"), "u1").canEdit(other)).toBe(true);
  });

  it("shows an investor the analysis numbers without analyze, edit or delete", () => {
    const investor = adAnalysisPermissions(access("advertising.view"), "u1");
    const { unmount } = render(<ExternalChannelAdAnalysis channel={analysed} can={investor} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    unmount();
    render(<ExternalChannelAdAnalysis channel={{ id: "c3", preview: {} } as never} can={investor} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText("No ad analysis yet")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers no sync or settings on a channel card without the sync handler", async () => {
    render(
      <TelegramChannelCatalogCard
        channel={{ id: "c1", title: "Owned", adminLinks: [{}], preview: {} } as never}
        onEditAnalysis={vi.fn()}
        onDeleteAnalysis={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Open settings/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Owned" }));
    expect(screen.getByText("Open channel")).toBeInTheDocument();
    expect(screen.getByTitle("Channel setup 0%")).toHaveTextContent("0");
    expect(screen.queryByText("Sync channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  });

  it("keeps sync status but hides sync and settings on the channel screen", () => {
    const props = { lastSyncTip: "Last sync: today", isSyncing: false, onSettings: vi.fn(), onSyncStatus: vi.fn(), onSync: vi.fn() };
    const { rerender } = render(<ChannelAnalyticsActions {...props} canEdit={false} />);
    expect(screen.getByRole("button", { name: "Sync status" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Settings|^Sync$|About sync/ })).not.toBeInTheDocument();
    rerender(<ChannelAnalyticsActions {...props} canEdit />);
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync" })).toBeInTheDocument();
  });

  it("shows no manual correction pencil when saving is not allowed", () => {
    render(
      <PostsTable
        channelId="c1"
        channelTitle="Chan"
        channelPhotoUrl={null}
        posts={[{ id: "p1", title: "Post", text: "Hi", manualOwnViews: 0, manualOwnReactions: 0 }] as never}
        subscribers={1}
        ownViewsPerPost={0}
        ownReactionsPerPost={0}
      />,
    );
    expect(screen.queryByTitle("Edit manual correction")).not.toBeInTheDocument();
  });
});
