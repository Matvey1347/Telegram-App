import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramSystemBotApi } from "@/lib/api";
import { useSystemBotWorkspaceSync } from "./use-system-bot-workspace-sync";

vi.mock("@/lib/api", () => ({
  telegramSystemBotApi: {
    connection: vi.fn(),
    selectCurrentWorkspace: vi.fn(),
  },
}));

describe("useSystemBotWorkspaceSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(telegramSystemBotApi.selectCurrentWorkspace).mockResolvedValue({
      success: true,
    });
  });

  it("synchronizes the initial website workspace and every explicit change", async () => {
    const { rerender } = renderHook(
      ({ workspaceId }) => useSystemBotWorkspaceSync(workspaceId),
      { initialProps: { workspaceId: "business" } },
    );

    await waitFor(() =>
      expect(telegramSystemBotApi.selectCurrentWorkspace).toHaveBeenCalledTimes(
        1,
      ),
    );
    rerender({ workspaceId: "test" });
    await waitFor(() =>
      expect(telegramSystemBotApi.selectCurrentWorkspace).toHaveBeenCalledTimes(
        2,
      ),
    );
  });

  it("does not resync the same workspace when AppShell remounts on another route", async () => {
    const workspaceId = "route-remount-workspace";
    const firstMount = renderHook(() =>
      useSystemBotWorkspaceSync(workspaceId),
    );

    await waitFor(() =>
      expect(telegramSystemBotApi.selectCurrentWorkspace).toHaveBeenCalledTimes(
        1,
      ),
    );
    firstMount.unmount();
    renderHook(() => useSystemBotWorkspaceSync(workspaceId));

    expect(telegramSystemBotApi.selectCurrentWorkspace).toHaveBeenCalledTimes(
      1,
    );
  });

  it("does not make a request before a website workspace is resolved", () => {
    renderHook(() => useSystemBotWorkspaceSync(""));
    expect(telegramSystemBotApi.selectCurrentWorkspace).not.toHaveBeenCalled();
  });

  it("never switches the selected website workspace to the bot workspace (R285)", async () => {
    vi.mocked(telegramSystemBotApi.connection).mockResolvedValue({
      connected: true,
      username: "matvii",
      firstName: "Matvii",
      connectedAt: "2026-08-29T08:00:00.000Z",
      currentWorkspaceId: "test",
      currentWorkspaceName: "Test",
      botUsername: "system_bot",
    });
    renderHook(() => useSystemBotWorkspaceSync("business"));

    fireEvent.focus(window);
    await act(() => Promise.resolve());

    expect(telegramSystemBotApi.connection).not.toHaveBeenCalled();
    expect(telegramSystemBotApi.selectCurrentWorkspace).toHaveBeenCalledTimes(
      1,
    );
  });
});
