import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelCatalogCard } from "./telegram-channel-catalog-card";
import { TelegramChannelsHeaderActions } from "./telegram-channels-header-actions";
import { telegramChannelsPermissions } from "./telegram-channels-permissions";

vi.mock("./channel-settings-modal", () => ({ ChannelSettingsModal: () => null }));
vi.mock("./channel-preview", () => ({
  ChannelPreview: ({ rightAction }: { rightAction: React.ReactNode }) => <div>{rightAction}</div>,
}));
vi.mock("./channel-economics-summary", () => ({ ChannelEconomicsSummary: () => null }));
vi.mock("./channel-traffic-attribution-summary", () => ({ ChannelTrafficAttributionSummary: () => null }));
vi.mock("./external-channel-ad-analysis", () => ({ ExternalChannelAdAnalysis: () => null }));

const access = (...permissionKeys: string[]) => ({ isOwner: false, permissionKeys });
const owned = { id: "c1", title: "Owned", adminLinks: [{}], preview: {} } as never;
const external = { id: "c2", title: "External", username: "@ext", adminLinks: [] } as never;

function renderCard(channel: never, keys: string[], archived = false) {
  const can = telegramChannelsPermissions(access(...keys));
  const target = archived ? ({ ...(channel as object), archivedAt: "2026-01-01" } as never) : channel;
  render(
    <TelegramChannelCatalogCard
      channel={target}
      onRestore={can.canEdit ? vi.fn() : undefined}
      onArchive={can.canEdit ? vi.fn() : undefined}
      onDelete={can.canDelete ? vi.fn() : undefined}
      onSync={vi.fn()}
      onRefreshPublicData={can.canCreate ? vi.fn() : undefined}
      onEditAnalysis={vi.fn()}
      onDeleteAnalysis={vi.fn()}
    />,
  );
}

async function openMenu(title: string) {
  await userEvent.click(screen.getByRole("button", { name: `Actions for ${title}` }));
}

describe("channel catalog permissions", () => {
  it("maps workspace access to the keys the API requires", () => {
    expect(telegramChannelsPermissions(access("channels.view"))).toEqual({ canCreate: false, canEdit: false, canDelete: false, canSeeIntake: false });
    expect(telegramChannelsPermissions(access("channels.editAny"))).toEqual({ canCreate: false, canEdit: true, canDelete: false, canSeeIntake: false });
    expect(telegramChannelsPermissions({ isOwner: true, permissionKeys: [] })).toEqual({ canCreate: true, canEdit: true, canDelete: true, canSeeIntake: true });
    expect(telegramChannelsPermissions(access("channels.view", "dashboard.view")).canSeeIntake).toBe(false);
    expect(telegramChannelsPermissions(access("dashboard.view", "advertising.view")).canSeeIntake).toBe(true);
    expect(telegramChannelsPermissions(undefined)).toEqual({ canCreate: false, canEdit: false, canDelete: false, canSeeIntake: false });
  });

  it("shows an investor no archive or delete on an owned channel card", async () => {
    renderCard(owned, ["channels.view"]);
    await openMenu("Owned");
    expect(screen.getByText("Open channel")).toBeInTheDocument();
    expect(screen.queryByText("Archive channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Delete channel")).not.toBeInTheDocument();
  });

  it("shows an investor no restore or delete on an archived channel card", async () => {
    renderCard(external, ["channels.view"], true);
    await openMenu("External");
    expect(screen.queryByText("Restore channel")).not.toBeInTheDocument();
    expect(screen.queryByText("Delete channel")).not.toBeInTheDocument();
  });

  it("hides refresh of public data without channels.create", async () => {
    renderCard(external, ["channels.view"]);
    await openMenu("External");
    expect(screen.queryByText("Refresh public data")).not.toBeInTheDocument();
  });

  it("gives an editor archive but not delete", async () => {
    renderCard(owned, ["channels.editAny"]);
    await openMenu("Owned");
    expect(screen.getByText("Archive channel")).toBeInTheDocument();
    expect(screen.queryByText("Delete channel")).not.toBeInTheDocument();
  });

  it("gives a member with create and delete rights refresh and delete", async () => {
    renderCard(external, ["channels.create", "channels.deleteAny"]);
    await openMenu("External");
    expect(screen.getByText("Refresh public data")).toBeInTheDocument();
    expect(screen.getByText("Delete channel")).toBeInTheDocument();
  });

  it("offers syncing all channels only when it is allowed", () => {
    const props = { tab: "channels" as const, canCreateChannels: false, hasChannels: true, canConnectAccount: false, onCreateNetwork: vi.fn(), onConnectAccount: vi.fn(), onExport: vi.fn(), onImport: vi.fn() };
    const { rerender } = render(<TelegramChannelsHeaderActions {...props} />);
    expect(screen.queryByRole("button", { name: "Sync all channels" })).not.toBeInTheDocument();
    rerender(<TelegramChannelsHeaderActions {...props} onSyncAll={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Sync all channels" })).toBeInTheDocument();
  });

  it("hides Import and Create network in the header without channels.create", () => {
    const props = { hasChannels: true, canConnectAccount: false, onCreateNetwork: vi.fn(), onConnectAccount: vi.fn(), onSyncAll: vi.fn(), onExport: vi.fn(), onImport: vi.fn() };
    const { rerender } = render(<TelegramChannelsHeaderActions {...props} tab="channels" canCreateChannels={false} />);
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    rerender(<TelegramChannelsHeaderActions {...props} tab="networks" canCreateChannels={false} />);
    expect(screen.queryByRole("button", { name: "Create network" })).not.toBeInTheDocument();
    rerender(<TelegramChannelsHeaderActions {...props} tab="networks" canCreateChannels />);
    expect(screen.getByRole("button", { name: "Create network" })).toBeInTheDocument();
  });
});
