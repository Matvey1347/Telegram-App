import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrmMessageListItem } from "@telegram-system/shared";
import { useCrmReactionAssets } from "./use-crm-reaction-assets";
import { crmChatActionsApi } from "./crm-chat-actions-api";

vi.mock("./crm-chat-actions-api", () => ({ crmChatActionsApi: { reactionAssets: vi.fn() } }));
const message = (id: string, emoji: string) => ({ id, contentMetadata: { reactions: [{ emoji, count: 1 }] } }) as unknown as CrmMessageListItem;
function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("reaction assets", () => {
  it("loads custom reactions together and leaves standard reactions alone", async () => {
    vi.mocked(crmChatActionsApi.reactionAssets).mockResolvedValue({ items: { "123": { type: "unicode", value: "🤝" } } });
    const { result } = renderHook(() => useCrmReactionAssets("workspace", "chat", [message("a", "custom:123"), message("b", "👍"), message("c", "custom:123")]), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current["123"]).toEqual({ type: "unicode", value: "🤝" }));
    expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledOnce();
    expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledWith("chat", ["a"], ["123"], expect.any(AbortSignal));
  });
  it("splits diverse documents into bounded batches", async () => {
    vi.mocked(crmChatActionsApi.reactionAssets).mockClear().mockResolvedValue({ items: {} });
    const rows = Array.from({ length: 11 }, (_, index) => message(String(index), `custom:${index + 1}`));
    renderHook(() => useCrmReactionAssets("workspace", "chat", rows), { wrapper: createWrapper() });
    await waitFor(() => expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledTimes(3));
    for (const call of vi.mocked(crmChatActionsApi.reactionAssets).mock.calls) expect(call[2].length).toBeLessThanOrEqual(5);
  });
  it("keeps the combined result stable during unrelated renders and scopes it by workspace", async () => {
    vi.mocked(crmChatActionsApi.reactionAssets).mockReset()
      .mockResolvedValueOnce({ items: { "123": { type: "unicode", value: "🤝" } } })
      .mockResolvedValueOnce({ items: {} });
    const messages = [message("a", "custom:123")];
    const { result, rerender } = renderHook(
      ({ workspace }) => useCrmReactionAssets(workspace, "chat", messages),
      { initialProps: { workspace: "workspace-a" }, wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current["123"]).toEqual({ type: "unicode", value: "🤝" }));
    const assets = result.current;
    rerender({ workspace: "workspace-a" });
    expect(result.current).toBe(assets);
    expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledOnce();

    rerender({ workspace: "workspace-b" });
    expect(result.current["123"]).toBeUndefined();
    await waitFor(() => expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledTimes(2));
  });

  it("reuses an asset when another authorized message references the same Premium emoji", async () => {
    vi.mocked(crmChatActionsApi.reactionAssets).mockReset().mockResolvedValue({ items: { "123": { type: "unicode", value: "👀" } } });
    const { rerender, result } = renderHook(({ rows }) => useCrmReactionAssets("workspace", "chat", rows), {
      initialProps: { rows: [message("new", "custom:123")] },
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current["123"]).toBeDefined());
    rerender({ rows: [message("older", "custom:123"), message("new", "custom:123")] });
    expect(result.current["123"]).toBeDefined();
    expect(crmChatActionsApi.reactionAssets).toHaveBeenCalledOnce();
  });

  it("does not request assets for ordinary reactions", () => {
    vi.mocked(crmChatActionsApi.reactionAssets).mockClear();
    renderHook(() => useCrmReactionAssets("workspace", "chat", [message("a", "❤️")]), { wrapper: createWrapper() });
    expect(crmChatActionsApi.reactionAssets).not.toHaveBeenCalled();
  });
});
