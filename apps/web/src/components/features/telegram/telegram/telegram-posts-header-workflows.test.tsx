import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { TestI18nProvider } from "@/test/render-with-i18n";
import { TelegramPostsHeaderWorkflows } from "./telegram-posts-header-workflows";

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

  it("keeps header controls inside the right inset reserved for the floating currency and reload controls", () => {
    const { container } = renderHeader(channel);
    const actions = container.querySelector("[data-app-page-header] > div:last-child > div");

    expect(actions?.className).not.toMatch(/min-w-\[720px\]/);
  });
});
