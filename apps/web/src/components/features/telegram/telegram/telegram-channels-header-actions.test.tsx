import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TelegramChannelsHeaderActions } from "./telegram-channels-header-actions";

describe("TelegramChannelsHeaderActions", () => {
  it("keeps only channel actions in the channels header", () => {
    render(
      <TelegramChannelsHeaderActions
        tab="channels"
        hasChannels
        onCreateNetwork={vi.fn()}
        onConnectAccount={vi.fn()}
        onSyncAll={vi.fn()}
        onExport={vi.fn()}
        onImport={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Message templates" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Schedules" })).not.toBeInTheDocument();
    for (const name of [
      "Sync all channels",
      "Export",
      "Import",
    ]) {
      expect(screen.getByRole("button", { name })).toHaveClass("bg-blue-600");
    }
  });
});
