import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelScopeSelector } from "./telegram-channel-scope-selector";

describe("TelegramChannelScopeSelector", () => {
  it("keeps the source label in the field border for both channel and network modes", () => {
    const changeMode = vi.fn();
    const props = { selectedNetworkId: "", selectedChannelIds: [], networks: [], channels: [], onModeChange: changeMode, onNetworkChange: vi.fn(), onChannelsChange: vi.fn(), label: "Channel source", floatingLabel: true };
    const view = render(<TelegramChannelScopeSelector {...props} mode="channels" />);
    expect(screen.getByRole("button", { name: "Channel source" })).toBeVisible();
    expect(document.querySelector('fieldset legend[data-label="Channel source"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Network" }));
    expect(changeMode).toHaveBeenCalledWith("network");
    view.rerender(<TelegramChannelScopeSelector {...props} mode="network" />);
    expect(screen.getByRole("button", { name: "Channel source" })).toBeVisible();
    view.rerender(<TelegramChannelScopeSelector {...props} mode="network" selectedNetworkId="n" networks={[{ id: "n", name: "News", channels: [] }]} />);
    expect(screen.getByRole("button", { name: "Channel source: News" })).toBeVisible();
  });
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
