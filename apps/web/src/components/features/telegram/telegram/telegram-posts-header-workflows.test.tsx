import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { TelegramPostsHeaderWorkflows } from "./telegram-posts-header-workflows";

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: { isOwner: true, permissionKeys: [] } } }) }));
vi.mock("./telegram-time-posts-control", () => ({
  TimePostsControl: () => null,
}));
vi.mock("./reschedule-channel-posts-button", () => ({
  RescheduleChannelPostsButton: ({ channelId }: { channelId: string }) => (
    <button type="button">Reschedule scheduled posts for {channelId}</button>
  ),
}));

const channel = {
  id: "channel-1",
  title: "News",
  isActive: true,
  canPostMessages: true,
  publishingCapabilities: {
    source: null,
    captionLengthMax: 1024,
    messageLengthMax: 4096,
    maxUploadFileSizeMb: null,
    supportsCustomEmoji: false,
    canPublishInlineButtons: false,
    checkedAt: null,
    isFallback: true,
  },
};

function renderHeader(selected?: typeof channel) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TestI18nProvider>
        <TelegramPostsHeaderWorkflows
          channel={selected}
          channels={[channel]}
          importMode={null}
          importTranslationsReady={false}
          onChannelChange={vi.fn()}
          onImportModeChange={vi.fn()}
        />
      </TestI18nProvider>
    </QueryClientProvider>,
  );
}

describe("TelegramPostsHeaderWorkflows", () => {
  it("shows only Import next to the channel select, without Mass Publications", () => {
    renderHeader(channel);

    expect(screen.getByRole("button", { name: "Import" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Mass Publications" }),
    ).not.toBeInTheDocument();
  });

  it("opens the unified import from the Import button", () => {
    const onImportModeChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestI18nProvider>
          <TelegramPostsHeaderWorkflows
            channel={channel}
            channels={[channel]}
            importMode={null}
            importTranslationsReady={false}
            onChannelChange={vi.fn()}
            onImportModeChange={onImportModeChange}
          />
        </TestI18nProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(onImportModeChange).toHaveBeenCalledWith("unified");
  });

  it("opens the calendar import window from the header, not only from tabs", () => {
    const onImportModeChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TestI18nProvider>
          <TelegramPostsHeaderWorkflows
            channel={channel}
            channels={[channel]}
            importMode={null}
            importTranslationsReady={false}
            onChannelChange={vi.fn()}
            onImportModeChange={onImportModeChange}
          />
        </TestI18nProvider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Calendar" }));
    expect(onImportModeChange).toHaveBeenCalledWith("calendar");
  });

  it("renders no header buttons while the route channel is unresolved", () => {
    renderHeader(undefined);

    expect(
      screen.queryByRole("button", { name: "Import" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mass Publications" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Reschedule scheduled posts for channel-1",
      }),
    ).not.toBeInTheDocument();
  });

  // jsdom has no layout: real geometry (no overlap with the floating UAH/reload
  // controls, no horizontal scroll at 1280/1024/768/320 px) is checked in the
  // browser per the PR acceptance. This only guards against reintroducing the
  // fixed 720px minimum width that pushed the buttons under those controls.
  it("does not force a fixed minimum width on the header actions", () => {
    const { container } = renderHeader(channel);
    const actions = container.querySelector(
      "[data-app-page-header] > div:last-child > div",
    );

    expect(actions).not.toBeNull();
    expect(actions?.className).not.toMatch(/min-w-\[\d+px\]/);
  });
});

it("keeps the channel select and import buttons on one row from sm up", () => {
  const { container } = renderHeader(channel);
  const actions = container.querySelector(
    "[data-app-page-header] > div:last-child > div",
  );

  expect(actions?.className).toContain("sm:flex-nowrap");
});

it("shows only the channel select in the new design", () => {
  render(
    <AppearanceProvider initialAppearance={{ design: "v2", theme: "light" }}>
      <QueryClientProvider client={new QueryClient()}>
        <TestI18nProvider>
          <TelegramPostsHeaderWorkflows channel={channel} channels={[channel]} importMode={null}
            importTranslationsReady={false} onChannelChange={vi.fn()} onImportModeChange={vi.fn()} />
        </TestI18nProvider>
      </QueryClientProvider>
    </AppearanceProvider>,
  );

  expect(screen.getByRole("heading", { name: "Telegram posts" })).toBeVisible();
  expect(screen.getByText("News")).toBeVisible();
  expect(screen.queryByText(/Create drafts/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Calendar" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Reschedule/ })).not.toBeInTheDocument();
});
