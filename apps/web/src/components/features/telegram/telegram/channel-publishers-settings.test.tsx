// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { telegramChannelsApi } from "@/lib/api";
import { ChannelPublishersSettings } from "./channel-publishers-settings";
import { useState } from "react";

const auth = vi.hoisted(() => ({ permissionKeys: ["channels.editAny"] }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    workspace: {
      access: { isOwner: false, permissionKeys: auth.permissionKeys },
    },
  }),
}));
vi.mock("@/lib/api", () => ({
  telegramChannelsApi: { setPublishers: vi.fn().mockResolvedValue([]) },
}));

const source = (
  sourceId: string,
  publishingOrder: number | null,
  sourceType = "BOT",
) => ({
  sourceId,
  sourceType,
  displayName: sourceId,
  publishingOrder,
  permissions: { canPostMessages: true },
});

function show() {
  function Settings() {
    const [draft, setDraft] = useState<string[] | null>(null);
    return (
      <ChannelPublishersSettings
        channelId="channel"
        sources={
          [
            source("free", null),
            source("reserve", 2),
            source("primary", 1),
            source("account", null, "MTPROTO"),
          ] as never
        }
        draft={draft}
        onDraftChange={setDraft}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Settings />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  auth.permissionKeys = ["channels.editAny"];
});

describe("ChannelPublishersSettings", () => {
  it("retains an edited publisher order across tab changes", () => {
    function Tabs() {
      const [visible, setVisible] = useState(true);
      const [draft, setDraft] = useState<string[] | null>(null);
      return (
        <>
          <button onClick={() => setVisible(!visible)}>Switch</button>
          {visible && (
            <ChannelPublishersSettings
              channelId="channel"
              sources={[source("free", null), source("primary", 1)] as never}
              draft={draft}
              onDraftChange={setDraft}
            />
          )}
        </>
      );
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Tabs />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Assign free" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(screen.getByRole("button", { name: "Remove free" })).toBeTruthy();
  });
  it("saves the chosen primary and reserve order", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Move up reserve" }));
    fireEvent.click(screen.getByRole("button", { name: "Assign free" }));
    fireEvent.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() =>
      expect(telegramChannelsApi.setPublishers).toHaveBeenCalledWith(
        "channel",
        ["reserve", "primary", "free"],
      ),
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
