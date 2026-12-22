import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelScopeSelector } from "./telegram-channel-scope-selector";

describe("TelegramChannelScopeSelector", () => {
  it("shows two avatars without channel names until the list opens", () => {
    render(
      <div style={{ width: 220 }}>
        <TelegramChannelScopeSelector
          mode="channels"
          selectedNetworkId=""
          selectedChannelIds={["a", "b"]}
          networks={[]}
          channels={[
            { id: "a", title: "First long channel name", photoUrl: "/first.png" },
            { id: "b", title: "Second long channel name", photoUrl: "/second.png" },
          ]}
          onModeChange={vi.fn()}
          onNetworkChange={vi.fn()}
          onChannelsChange={vi.fn()}
        />
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "2 options selected" });
    for (const title of ["First long channel name", "Second long channel name"]) {
      expect(within(trigger).getByTitle(title)).toBeInTheDocument();
      expect(within(trigger).queryByText(title)).not.toBeInTheDocument();
    }

    fireEvent.click(trigger);
    expect(screen.getByText("First long channel name")).toBeVisible();
    expect(screen.getByText("Second long channel name")).toBeVisible();
  });
});
