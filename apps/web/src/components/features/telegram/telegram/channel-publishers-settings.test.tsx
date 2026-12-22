// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { ChannelPublishersSettings } from "./channel-publishers-settings";

const auth = vi.hoisted(() => ({ permissionKeys: ["channels.editAny"] }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ workspace: { access: { isOwner: false, permissionKeys: auth.permissionKeys } } }),
}));
vi.mock("@/lib/api", () => ({ telegramChannelsApi: { setPublishers: vi.fn().mockResolvedValue([]) } }));

const source = (sourceId: string, publishingOrder: number | null, sourceType = "BOT") => ({
  sourceId,
  sourceType,
  displayName: sourceId,
  publishingOrder,
  permissions: { canPostMessages: true },
});

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelPublishersSettings
        channelId="channel"
        sources={[source("free", null), source("reserve", 2), source("primary", 1), source("account", null, "MTPROTO")] as never}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  auth.permissionKeys = ["channels.editAny"];
});

describe("ChannelPublishersSettings", () => {
  it("saves the chosen primary and reserve order", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Move up reserve" }));
    fireEvent.click(screen.getByRole("button", { name: "Assign free" }));
    fireEvent.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() =>
      expect(telegramChannelsApi.setPublishers).toHaveBeenCalledWith("channel", ["reserve", "primary", "free"]),
    );
    expect(screen.queryByText("account")).toBeNull();
  });

  it("is read-only without channels.editAny", () => {
    auth.permissionKeys = [];
    show();
    expect(screen.getByText("primary")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
